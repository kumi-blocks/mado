package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

const testOrigin = "https://console.kumi.test"

// memoryFlows keeps the sign-ins and the sessions; the session store's other methods are never reached here.
type memoryFlows struct {
	domain.SessionStore
	flows    map[string]domain.SignInFlow
	sessions []domain.Session
}

func (m *memoryFlows) RunInTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

func (m *memoryFlows) InsertSignInFlow(_ context.Context, f domain.SignInFlow) error {
	m.flows[string(f.IDHash)] = f
	return nil
}

func (m *memoryFlows) GetSignInFlow(_ context.Context, idHash []byte) (domain.SignInFlow, bool, error) {
	f, ok := m.flows[string(idHash)]
	return f, ok, nil
}

func (m *memoryFlows) UpdateSignInFlow(_ context.Context, f domain.SignInFlow) error {
	m.flows[string(f.IDHash)] = f
	return nil
}

func (m *memoryFlows) DeleteSignInFlow(_ context.Context, idHash []byte) error {
	delete(m.flows, string(idHash))
	return nil
}

func (m *memoryFlows) DeleteExpiredSignInFlows(context.Context, time.Time) (int64, error) {
	return 0, nil
}

func (m *memoryFlows) InsertSession(_ context.Context, s domain.Session) error {
	m.sessions = append(m.sessions, s)
	return nil
}

// ssoKagi is Kagi's discover and SSO; any other call panics.
type ssoKagi struct {
	domain.IdentityProvider
	tenant   ids.UUID
	finish   domain.SignInStep
	refuse   error
	finished []domain.SSOFinish
}

func (k *ssoKagi) DiscoverSignIn(context.Context, domain.SignInClient, string) (domain.SignInMethods, error) {
	return domain.SignInMethods{SSO: &domain.SSOProvider{ID: "corp", DisplayName: "Acme"}}, nil
}

func (k *ssoKagi) StartSSOSignIn(context.Context, domain.SSOStart) (domain.SSORedirect, error) {
	return domain.SSORedirect{AuthorizeURL: "https://idp.acme.test/authorize", FlowToken: "flow-sso", State: "state-1"}, nil
}

func (k *ssoKagi) FinishSSOSignIn(_ context.Context, r domain.SSOFinish) (domain.SignInStep, error) {
	k.finished = append(k.finished, r)
	return k.finish, k.refuse
}

func (k *ssoKagi) ExchangeCode(context.Context, domain.CodeExchange) (domain.TokenSet, error) {
	return domain.TokenSet{RefreshToken: "refresh", IDToken: "id"}, nil
}

func (k *ssoKagi) VerifyIdentity(_ context.Context, _ domain.TokenSet, tenantID ids.UUID, _ string) (domain.Identity, error) {
	return domain.Identity{Subject: "ana", TenantID: tenantID, AMR: []string{"fed"}}, nil
}

// signInMux puts the sign-in guard in front of every route, as the console's router does for /bff/sign-in.
type signInMux struct {
	*http.ServeMux
	guard *SignInGuard
}

func (m signInMux) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	m.Handle(pattern, m.guard.Wrap(http.HandlerFunc(handler)))
}

type ssoConsole struct {
	router http.Handler
	flows  *memoryFlows
	kagi   *ssoKagi
}

func newSSOConsole(t *testing.T) ssoConsole {
	t.Helper()
	flows, kagi := &memoryFlows{flows: map[string]domain.SignInFlow{}}, &ssoKagi{tenant: ids.NewV7()}
	logger := slog.New(slog.DiscardHandler)
	deps := command.LoginDeps{UnitOfWork: flows, Flows: flows, Sessions: flows, Identity: kagi, Clock: clock.System(), Logger: logger}
	h := Handlers{Logger: logger, SignIn: SignInHandlers{Start: command.NewStartSignIn(deps), Discover: command.NewDiscoverSignIn(deps),
		SSOStart: command.NewStartSSOSignIn(deps), SSOFinish: command.NewFinishSSOSignIn(deps), Resume: command.NewResumeSignIn(deps)}}
	guard := NewSignInGuard(flows, clock.System(), testOrigin, auth.TrustedProxies{}, nil, logger)
	mux := http.NewServeMux()
	h.MountBrowserRoutes(mux, guard)
	httpkit.NewAPI(signInMux{ServeMux: mux, guard: guard}, ListCatalog(), h.SignIn.Register)
	return ssoConsole{router: mux, flows: flows, kagi: kagi}
}

func (c ssoConsole) send(t *testing.T, method, target, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, testOrigin+target, strings.NewReader(body))
	r.Header.Set("Origin", testOrigin)
	r.Header.Set("Content-Type", "application/json")
	for _, cookie := range cookies {
		r.AddCookie(cookie)
	}
	if csrf := findCSRF(c, cookies); csrf != "" {
		r.Header.Set(CSRFHeader, csrf)
	}
	w := httptest.NewRecorder()
	c.router.ServeHTTP(w, r)
	return w
}

func findCSRF(c ssoConsole, cookies []*http.Cookie) string {
	for _, cookie := range cookies {
		if f, ok := c.flows.flows[string(domain.HashSecret(cookie.Value))]; ok && cookie.Name == httpkit.SignInCookie {
			return f.CSRFToken
		}
	}
	return ""
}

func readCookie(t *testing.T, w *httptest.ResponseRecorder, name string) *http.Cookie {
	t.Helper()
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == name {
			return cookie
		}
	}
	t.Fatalf("no %s cookie in %v", name, w.Header().Values("Set-Cookie"))
	return nil
}

// goToProvider opens a sign-in, types the email and asks for the provider, answering both cookies of the browser.
func (c ssoConsole) goToProvider(t *testing.T) (*http.Cookie, *http.Cookie) {
	t.Helper()
	login := readCookie(t, c.send(t, http.MethodGet, "/bff/sign-in?return_to=/ledger", ""), httpkit.SignInCookie)
	if w := c.send(t, http.MethodPost, "/bff/sign-in/discover", `{"email":"ana@acme.test"}`, login); w.Code != http.StatusOK {
		t.Fatalf("discover = %d %s", w.Code, w.Body)
	}
	w := c.send(t, http.MethodPost, "/bff/sign-in/sso/start", "", login)
	var body struct {
		AuthorizeURL string `json:"authorize_url"`
	}
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.AuthorizeURL != "https://idp.acme.test/authorize" {
		t.Fatalf("sso/start = %d %s", w.Code, w.Body)
	}
	return login, readCookie(t, w, httpkit.SSOCookie)
}

func TestOnlyTheSSOCookieIsLax(t *testing.T) {
	c := newSSOConsole(t)
	login, sso := c.goToProvider(t)
	if login.SameSite != http.SameSiteStrictMode {
		t.Errorf("login cookie SameSite = %v", login.SameSite)
	}
	if sso.SameSite != http.SameSiteLaxMode || !sso.HttpOnly || !sso.Secure || sso.Path != "/" || sso.Domain != "" ||
		sso.MaxAge != int(domain.LoginLifetime.Seconds()) || sso.Value != login.Value {
		t.Errorf("SSO cookie = %+v", sso)
	}
}

func TestTheCallbackChecksTheCookieAndTheStateBeforeKagi(t *testing.T) {
	c := newSSOConsole(t)
	_, sso := c.goToProvider(t)
	cases := map[string]struct {
		target  string
		cookies []*http.Cookie
		reason  string
	}{
		"no cookie":      {"/bff/sso/callback?state=state-1&code=c", nil, "expired"},
		"another state":  {"/bff/sso/callback?state=state-2&code=c", []*http.Cookie{sso}, "failed"},
		"no state":       {"/bff/sso/callback?code=c", []*http.Cookie{sso}, "failed"},
		"an unknown one": {"/bff/sso/callback?state=state-1&code=c", []*http.Cookie{{Name: httpkit.SSOCookie, Value: "forged"}}, "expired"},
	}
	for name, tc := range cases {
		w := c.send(t, http.MethodGet, tc.target, "", tc.cookies...)
		if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/sign-in?sso_error="+tc.reason {
			t.Errorf("%s: %d to %s", name, w.Code, w.Header().Get("Location"))
		}
		if cleared := readCookie(t, w, httpkit.SSOCookie); cleared.MaxAge >= 0 {
			t.Errorf("%s: the SSO cookie stays: %+v", name, cleared)
		}
	}
	if len(c.kagi.finished) != 0 {
		t.Fatalf("Kagi was called: %+v", c.kagi.finished)
	}
}

func TestTheCallbackSendsTheBrowserBackToTheSecondFactor(t *testing.T) {
	c := newSSOConsole(t)
	login, sso := c.goToProvider(t)
	c.kagi.finish = domain.SignInStep{Next: domain.StageMFA, FlowToken: "flow-mfa"}
	w := c.send(t, http.MethodGet, "/bff/sso/callback?state=state-1&code=idp-code", "", sso)
	if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/sign-in?sso=continue" {
		t.Fatalf("callback = %d to %s", w.Code, w.Header().Get("Location"))
	}
	if got := c.kagi.finished[0]; got.FlowToken != "flow-sso" || got.State != "state-1" || got.Code != "idp-code" {
		t.Errorf("sso/finish = %+v", got)
	}
	resumed := c.send(t, http.MethodGet, "/bff/sign-in/flow", "", login)
	var progress struct {
		Stage     string `json:"stage"`
		CSRFToken string `json:"csrf_token"`
		ReturnTo  string `json:"return_to"`
	}
	if resumed.Code != http.StatusOK || json.Unmarshal(resumed.Body.Bytes(), &progress) != nil || progress.Stage != "mfa" ||
		progress.CSRFToken == "" || progress.ReturnTo != "/ledger" || resumed.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("resume = %d %s", resumed.Code, resumed.Body)
	}
}

func TestTheCallbackOpensTheSession(t *testing.T) {
	c := newSSOConsole(t)
	_, sso := c.goToProvider(t)
	c.kagi.finish = domain.SignInStep{Code: "code", TenantID: c.kagi.tenant}
	w := c.send(t, http.MethodGet, "/bff/sso/callback?state=state-1&code=idp-code", "", sso)
	if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/ledger" || len(c.flows.sessions) != 1 {
		t.Fatalf("callback = %d to %s", w.Code, w.Header().Get("Location"))
	}
	session := readCookie(t, w, httpkit.SessionCookie)
	if session.SameSite != http.SameSiteStrictMode || session.Value != c.flows.sessions[0].ID {
		t.Errorf("session cookie = %+v", session)
	}
	if cleared := readCookie(t, w, httpkit.SignInCookie); cleared.MaxAge >= 0 {
		t.Errorf("the login cookie stays: %+v", cleared)
	}
}

func TestARefusedReturnSaysOnlyAGenericReason(t *testing.T) {
	for code, reason := range map[errs.Definition]string{domain.ErrLoginFailed: "failed", domain.ErrProductUnavailable: "unavailable",
		domain.ErrAddressNotAllowed: "address"} {
		c := newSSOConsole(t)
		_, sso := c.goToProvider(t)
		c.kagi.refuse = errs.New(code, "")
		w := c.send(t, http.MethodGet, "/bff/sso/callback?"+url.Values{"state": {"state-1"}, "error": {"access_denied"}}.Encode(), "", sso)
		if location := w.Header().Get("Location"); location != "/sign-in?sso_error="+reason {
			t.Errorf("%s: to %s", code.Code, location)
		}
		if len(c.flows.flows) != 0 {
			t.Errorf("%s: the refused flow stays", code.Code)
		}
	}
}
