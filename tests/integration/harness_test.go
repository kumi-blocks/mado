//go:build integration

package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"
	"github.com/kumi-blocks/libs/kumi-store/go/postgres"
	"github.com/kumi-blocks/libs/kumi-testkit/go/pgtest"

	"github.com/kumi-blocks/mado/internal/console/adapters/contract"
	"github.com/kumi-blocks/mado/internal/console/adapters/kagi"
	sessionspg "github.com/kumi-blocks/mado/internal/console/adapters/postgres"
	"github.com/kumi-blocks/mado/internal/console/adapters/upstream"
	"github.com/kumi-blocks/mado/internal/console/httpapi"
	"github.com/kumi-blocks/mado/internal/platform/bootstrap"
	"github.com/kumi-blocks/mado/internal/platform/migrate"
	"github.com/kumi-blocks/mado/internal/platform/pgtx"
	"github.com/kumi-blocks/mado/migrations"
)

type harness struct {
	t        *testing.T
	kagi     *fakeKagi
	mado     *httptest.Server
	store    *sessionspg.Store
	platform ids.UUID
	logs     *lockedBuffer
}

// lockedBuffer keeps every log line of the console, at every level, for the tests that look for what must never
// be logged.
type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	ctx := context.Background()
	db, err := postgresServer.CreateDatabase(ctx, "mado_"+strings.ReplaceAll(ids.NewV7().String(), "-", ""))
	if err != nil {
		t.Fatal(err)
	}
	migrator, err := migrate.New(db.AdminURL, pgtest.AppRole, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrator.Up(ctx); err != nil {
		t.Fatal(err)
	}
	pool, err := postgres.NewPool(ctx, postgres.Config{URL: db.AppURL, MaxConns: 10})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	k, _ := keystest.NewKeys(t, "mado-sessions")
	h := &harness{t: t, kagi: startFakeKagi(t), platform: ids.NewV7(), store: sessionspg.NewStore(pgtx.New(pool), k.Cipher()),
		logs: &lockedBuffer{}}
	var router http.Handler
	h.mado = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { router.ServeHTTP(w, r) }))
	t.Cleanup(h.mado.Close)
	h.kagi.madoJWKS = h.mado.URL + "/bff/jwks"
	h.kagi.platform = h.platform
	var product *httptest.Server
	product = httptest.NewServer(newFakeProduct(t, func() string { return product.URL }))
	t.Cleanup(product.Close)
	identity := kagi.NewClient(kagi.Config{Issuer: h.kagi.URL(), ClientRing: "mado-client"}, h.mado.URL, h.kagi.URL(), k.Signer(), clock.System())
	if err = identity.EnsureClientKey(ctx); err != nil {
		t.Fatal(err)
	}
	up, err := upstream.NewClient(map[string]string{"kagi": h.kagi.URL(), "kanri": product.URL, "kura": product.URL, "nagare": product.URL,
		"kiroku": product.URL})
	if err != nil {
		t.Fatal(err)
	}
	console, err := bootstrap.NewConsole(bootstrap.ConsoleDeps{Store: h.store, Identity: identity, Upstream: up,
		Contract: contract.Config{Source: contract.SourceKanri}, PlatformTenantID: h.platform, PublicOrigin: h.mado.URL,
		Clock: clock.System(), Logger: slog.New(slog.NewMultiHandler(newTestLogger(t).Handler(),
			slog.NewTextHandler(h.logs, &slog.HandlerOptions{Level: slog.LevelDebug})))})
	if err != nil {
		t.Fatal(err)
	}
	if router, err = console.NewRouter(); err != nil {
		t.Fatal(err)
	}
	return h
}

// browser keeps cookies by hand, since httptest serves http and the console's cookies are Secure.
type browser struct {
	h         *harness
	cookies   map[string]string
	csrf      string
	loginCSRF string
}

func (h *harness) newBrowser() *browser { return &browser{h: h, cookies: map[string]string{}} }

var noRedirects = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (b *browser) send(req *http.Request) *http.Response {
	b.h.t.Helper()
	for name, value := range b.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	resp, err := noRedirects.Do(req)
	if err != nil {
		b.h.t.Fatal(err)
	}
	for _, c := range resp.Cookies() {
		if c.MaxAge < 0 || c.Value == "" {
			delete(b.cookies, c.Name)
		} else {
			b.cookies[c.Name] = c.Value
		}
	}
	return resp
}

func (b *browser) get(target string) *http.Response {
	b.h.t.Helper()
	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		b.h.t.Fatal(err)
	}
	return b.send(req)
}

// addPerson makes someone of the tenant Kagi knows, with the TOTP already enrolled, and answers the email.
func (h *harness) addPerson(tenant ids.UUID, subject string, amr ...string) string {
	email := subject + "@" + tenant.String() + ".test"
	h.kagi.addPerson(email, &fakePerson{tenantID: tenant, subject: subject, password: "secret-" + subject, enrolled: true, amr: amr})
	return email
}

// startSignIn opens a sign-in in the browser, as the console's sign-in screen does first.
func (b *browser) startSignIn(returnTo string) int {
	b.h.t.Helper()
	query := url.Values{}
	if returnTo != "" {
		query.Set("return_to", returnTo)
	}
	return b.openSignIn(query)
}

func (b *browser) openSignIn(query url.Values) int {
	b.h.t.Helper()
	resp := b.get(b.h.mado.URL + "/bff/sign-in?" + query.Encode())
	defer func() { _ = resp.Body.Close() }()
	var body struct {
		CSRFToken string `json:"csrf_token"`
	}
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			b.h.t.Fatal(err)
		}
		b.loginCSRF = body.CSRFToken
	}
	return resp.StatusCode
}

// step posts one step of the sign-in with the origin and the CSRF token of the flow.
func (b *browser) step(path, body string) (int, map[string]any) {
	b.h.t.Helper()
	status, answer, _ := b.call(call{method: http.MethodPost, path: "/bff/sign-in/" + path, body: body,
		header: map[string]string{httpapi.CSRFHeader: b.loginCSRF}})
	return status, answer
}

// signIn walks the console's sign-in for a person with the TOTP enrolled and answers where it says to go.
func (b *browser) signIn(email, returnTo string) string {
	b.h.t.Helper()
	if status := b.startSignIn(returnTo); status != http.StatusOK {
		b.h.t.Fatalf("start sign-in = %d", status)
	}
	password := "secret-" + email[:strings.Index(email, "@")]
	for _, s := range []struct{ path, body, next string }{
		{"discover", toJSONString(map[string]string{"email": email}), ""},
		{"password", toJSONString(map[string]string{"password": password}), "mfa"},
		{"mfa/verify", toJSONString(map[string]string{"passcode": fakePasscode}), "done"},
	} {
		status, body := b.step(s.path, s.body)
		if status != http.StatusOK || (s.next != "" && body["next"] != s.next) {
			b.h.t.Fatalf("%s = %d %v", s.path, status, body)
		}
		if s.next == "done" {
			returnTo, _ := body["return_to"].(string)
			return returnTo
		}
	}
	return ""
}

func toJSONString(v any) string {
	raw, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func (b *browser) readMe() (httpapi.MeBody, int) {
	b.h.t.Helper()
	resp := b.get(b.h.mado.URL + "/bff/me")
	defer func() { _ = resp.Body.Close() }()
	var me httpapi.MeBody
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&me); err != nil {
			b.h.t.Fatal(err)
		}
		b.csrf = me.CSRFToken
	}
	return me, resp.StatusCode
}

type call struct {
	method, path, body string
	header             map[string]string
	noCSRF             bool
}

func (b *browser) call(c call) (int, map[string]any, http.Header) {
	b.h.t.Helper()
	req, err := http.NewRequest(c.method, b.h.mado.URL+c.path, strings.NewReader(c.body))
	if err != nil {
		b.h.t.Fatal(err)
	}
	if c.body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if !c.noCSRF {
		req.Header.Set("Origin", b.h.mado.URL)
		req.Header.Set(httpapi.CSRFHeader, b.csrf)
	}
	req.Header.Set("User-Agent", "integration-browser")
	for k, v := range c.header {
		req.Header.Set(k, v)
	}
	resp := b.send(req)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return resp.StatusCode, body, resp.Header
}
