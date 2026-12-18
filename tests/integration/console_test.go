//go:build integration

package integration

import (
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/httpapi"
)

const (
	createTransaction  = "/api/kura/kura/v1/transactions"
	createSubscription = "/api/nagare/nagare/v1/subscriptions"
	listUsers          = "/api/kagi/v1/users"
)

func newTestLogger(t *testing.T) *slog.Logger {
	return slog.New(slog.NewTextHandler(testWriter{t}, &slog.HandlerOptions{Level: slog.LevelWarn}))
}

type testWriter struct{ t *testing.T }

func (w testWriter) Write(p []byte) (int, error) {
	w.t.Log(strings.TrimSpace(string(p)))
	return len(p), nil
}

func TestAnAdminSignsInUsesTheConsoleAndSignsOut(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura", "nagare")
	b := h.newBrowser()
	if landed := b.signIn(h.addPerson(tenant, "user-1"), ""); landed != "/" {
		t.Fatalf("landed on %s", landed)
	}
	if _, ok := b.cookies["__Host-mado"]; !ok {
		t.Fatal("no session cookie")
	}
	if _, ok := b.cookies["__Host-mado-login"]; ok {
		t.Error("the login cookie outlived the sign-in")
	}
	checkAdminMenu(t, b, tenant)

	status, body, header := b.call(call{method: http.MethodGet, path: listUsers + "?limit=10"})
	if status != http.StatusOK || body["path"] != "/v1/users" || body["query"] != "limit=10" || body["cookie"] != "" {
		t.Errorf("list users = %d %v", status, body)
	}
	if header.Get("Set-Cookie") != "" {
		t.Error("a product cookie reached the browser")
	}
	status, body, _ = b.call(call{method: http.MethodPost, path: createTransaction, body: `{"amount":"10.00"}`,
		header: map[string]string{"Idempotency-Key": "tx-1"}})
	if status != http.StatusCreated || body["idempotency_key"] != "tx-1" {
		t.Errorf("create transaction = %d %v", status, body)
	}
	status, _, _ = b.call(call{method: http.MethodPost, path: createSubscription, body: `{}`})
	if status != http.StatusCreated {
		t.Errorf("create subscription = %d", status)
	}

	checkLogout(t, h, b)
}

func checkAdminMenu(t *testing.T, b *browser, tenant ids.UUID) {
	t.Helper()
	me, status := b.readMe()
	if status != http.StatusOK || me.Area != "tenant" || !me.MFA || me.TenantID != tenant.String() || me.User.Name != "Test Admin" {
		t.Fatalf("me = %d %+v", status, me)
	}
	for _, op := range []string{"kagi.listUsers", "kagi.createApp", "kura.createTransaction", "nagare.createSubscription", "kanri.getOwnTenant"} {
		if !slices.Contains(me.Operations, op) {
			t.Errorf("operations miss %s: %v", op, me.Operations)
		}
	}
	if slices.Contains(me.Operations, "kanri.listTenants") {
		t.Error("a customer is offered the operator's tenants")
	}
}

func checkLogout(t *testing.T, h *harness, b *browser) {
	t.Helper()
	status, body, _ := b.call(call{method: http.MethodPost, path: "/bff/logout"})
	if status != http.StatusNoContent {
		t.Fatalf("logout = %d %v", status, body)
	}
	if len(h.kagi.revoked) != 1 {
		t.Errorf("revoked = %v", h.kagi.revoked)
	}
	if _, status = b.readMe(); status != http.StatusUnauthorized {
		t.Errorf("me after logout = %d", status)
	}
}

func TestAWriteWithoutTheCSRFTokenOrFromAnotherOriginIsRefused(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "nagare")
	b := h.newBrowser()
	b.signIn(h.addPerson(tenant, "user-1"), "")
	b.readMe()
	if status, body, _ := b.call(call{method: http.MethodPost, path: createSubscription, body: `{}`, noCSRF: true}); status != http.StatusForbidden || body["code"] != "MADO-0003" {
		t.Errorf("no csrf = %d %v", status, body)
	}
	status, body, _ := b.call(call{method: http.MethodPost, path: createSubscription, body: `{}`, header: map[string]string{"Origin": "https://evil.test"}})
	if status != http.StatusForbidden || body["code"] != "MADO-0003" {
		t.Errorf("other origin = %d %v", status, body)
	}
}

func TestOnlyDeclaredOperationsAreForwarded(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	b := h.newBrowser()
	b.signIn(h.addPerson(tenant, "user-1"), "")
	b.readMe()
	for _, path := range []string{"/api/kura/kura/v1/admin/backdoor", "/api/kura/v1/transactions", "/api/unknown/v1/x", "/api/kagi/api/get-users"} {
		if status, body, _ := b.call(call{method: http.MethodGet, path: path}); status != http.StatusNotFound || body["code"] != "MADO-0004" {
			t.Errorf("%s = %d %v", path, status, body)
		}
	}
	if status, _, _ := b.call(call{method: http.MethodGet, path: "/api/kura/kura/v1/ledgers"}); status != http.StatusOK {
		t.Errorf("declared operation = %d", status)
	}
}

// A session without mfa no longer happens in normal use (ADR 30): MADO-0001 stays as the safety net, and the
// console has the email to fill the sign-in again.
func TestMoneyWithoutTheSecondFactorAsksForTheStepUp(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	email := h.addPerson(tenant, "user-2", "pwd")
	b := h.newBrowser()
	b.signIn(email, "")
	before, _ := b.readMe()
	if before.MFA || slices.Contains(before.Operations, "kura.createTransaction") || before.User.Email != email {
		t.Fatalf("a session without mfa is offered money: %+v", before)
	}
	status, body, _ := b.call(call{method: http.MethodPost, path: createTransaction, body: `{}`})
	if status != http.StatusUnauthorized || body["code"] != "MADO-0001" {
		t.Fatalf("money without mfa = %d %v", status, body)
	}
}

func TestTwoTabsRenewingAtOnceSpendTheRefreshTokenOnce(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "nagare")
	b := h.newBrowser()
	b.signIn(h.addPerson(tenant, "user-1"), "")
	b.csrf = "unused"
	var wg sync.WaitGroup
	statuses := make([]int, 8)
	for i := range statuses {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req, _ := http.NewRequest(http.MethodGet, h.mado.URL+"/api/nagare/nagare/v1/subscriptions", nil)
			req.AddCookie(&http.Cookie{Name: "__Host-mado", Value: b.cookies["__Host-mado"]})
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			_, _ = io.Copy(io.Discard, resp.Body)
			_ = resp.Body.Close()
			statuses[i] = resp.StatusCode
		}()
	}
	wg.Wait()
	for i, s := range statuses {
		if s != http.StatusOK {
			t.Errorf("tab %d = %d", i, s)
		}
	}
	renewed, reused := h.kagi.countRefreshes("urn:kumi:nagare")
	if renewed != 1 || reused != 0 {
		t.Errorf("nagare renewals = %d, reused refresh tokens = %d", renewed, reused)
	}
}

func TestATemporaryPasswordIsChangedThenTheTOTPEnrolledOnTheConsoleScreen(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	email := "nova@" + tenant.String() + ".test"
	h.kagi.addPerson(email, &fakePerson{tenantID: tenant, subject: "nova", password: "temporary-1", temporary: true})
	b := h.newBrowser()
	if status := b.startSignIn("/ledger"); status != http.StatusOK {
		t.Fatalf("start = %d", status)
	}
	walkSignIn(t, b, []signInStep{
		{"discover", `{"email":"` + email + `"}`, http.StatusOK, "", ""},
		{"password", `{"password":"wrong"}`, http.StatusBadRequest, "", "MADO-0005"},
		{"password", `{"password":"temporary-1"}`, http.StatusOK, "password_change", ""},
		{"mfa/setup", ``, http.StatusBadRequest, "", "MADO-0011"},
		{"password-change", `{"new_password":"short"}`, http.StatusBadRequest, "", "MADO-0016"},
		{"password-change", `{"new_password":"a-long-new-password"}`, http.StatusOK, "mfa_setup", ""},
		{"mfa/verify", `{"passcode":"` + fakePasscode + `"}`, http.StatusBadRequest, "", "MADO-0011"},
		{"mfa/confirm", `{"passcode":"000000"}`, http.StatusBadRequest, "", "MADO-0014"},
	})
	status, body := b.step("mfa/setup", "")
	if status != http.StatusOK || !strings.HasPrefix(fmt.Sprint(body["otpauth_url"]), "otpauth://totp/") || body["secret"] == "" {
		t.Fatalf("setup = %d %v", status, body)
	}
	status, body = b.step("mfa/confirm", `{"passcode":"`+fakePasscode+`"}`)
	if status != http.StatusOK || body["next"] != "done" || body["return_to"] != "/ledger" || fmt.Sprint(body["recovery_codes"]) != "[rec-1 rec-2]" {
		t.Fatalf("confirm = %d %v", status, body)
	}
	me, status := b.readMe()
	if status != http.StatusOK || !me.MFA || me.TenantID != tenant.String() || me.User.Email != email {
		t.Fatalf("me = %d %+v", status, me)
	}
	checkNothingLeaked(t, h, "temporary-1", "a-long-new-password")
}

type signInStep struct {
	path, body string
	status     int
	next, code string
}

func walkSignIn(t *testing.T, b *browser, steps []signInStep) {
	t.Helper()
	for _, s := range steps {
		status, body := b.step(s.path, s.body)
		if status != s.status || (s.next != "" && body["next"] != s.next) || (s.code != "" && body["code"] != s.code) {
			t.Fatalf("%s %s = %d %v", s.path, s.body, status, body)
		}
	}
}

// checkNothingLeaked: Kagi saw the browser's own address, and no password reached the console's logs.
func checkNothingLeaked(t *testing.T, h *harness, passwords ...string) {
	t.Helper()
	for _, ip := range h.kagi.readClientIPs() {
		if ip != "127.0.0.1" {
			t.Errorf("Kagi saw the browser at %s", ip)
		}
	}
	logs := h.logs.String()
	for _, password := range passwords {
		if strings.Contains(logs, password) {
			t.Errorf("a password reached the logs:\n%s", logs)
		}
	}
}

func TestTheSignInCookieIsStrictAndTheFlowTokenNeverReachesTheBrowser(t *testing.T) {
	h := newHarness(t)
	email := h.addPerson(ids.NewV7(), "user-1")
	resp, err := http.Get(h.mado.URL + "/bff/sign-in")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	cookie := resp.Header.Get("Set-Cookie")
	for _, want := range []string{"__Host-mado-login=", "HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=600"} {
		if !strings.Contains(cookie, want) {
			t.Errorf("login cookie %q lacks %s", cookie, want)
		}
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("cache-control = %q", resp.Header.Get("Cache-Control"))
	}
	b := h.newBrowser()
	b.startSignIn("")
	b.step("discover", `{"email":"`+email+`"}`)
	_, body := b.step("password", `{"password":"secret-user-1"}`)
	if _, ok := body["flow_token"]; ok || body["next"] != "mfa" {
		t.Errorf("password answered %v", body)
	}
}

func TestASignInStepFromAnotherBrowserOrSiteIsRefused(t *testing.T) {
	h := newHarness(t)
	email := h.addPerson(ids.NewV7(), "user-1")
	victim := h.newBrowser()
	victim.startSignIn("")
	victim.step("discover", `{"email":"`+email+`"}`)

	attacker := h.newBrowser()
	attacker.loginCSRF = victim.loginCSRF
	if status, body := attacker.step("password", `{"password":"secret-user-1"}`); status != http.StatusBadRequest || body["code"] != "MADO-0011" {
		t.Errorf("without the login cookie = %d %v", status, body)
	}
	attacker.cookies["__Host-mado-login"] = victim.cookies["__Host-mado-login"]
	attacker.loginCSRF = "guess"
	if status, body := attacker.step("password", `{"password":"secret-user-1"}`); status != http.StatusForbidden || body["code"] != "MADO-0003" {
		t.Errorf("with a wrong CSRF token = %d %v", status, body)
	}
	status, body, _ := attacker.call(call{method: http.MethodPost, path: "/bff/sign-in/password", body: `{"password":"x"}`,
		header: map[string]string{"Origin": "https://evil.test", httpapi.CSRFHeader: victim.loginCSRF}})
	if status != http.StatusForbidden || body["code"] != "MADO-0003" {
		t.Errorf("from another origin = %d %v", status, body)
	}

	if status, body = victim.step("password", `{"password":"secret-user-1"}`); status != http.StatusOK || body["next"] != "mfa" {
		t.Fatalf("the browser that started = %d %v", status, body)
	}
	loginCookie := victim.cookies["__Host-mado-login"]
	if status, body = victim.step("mfa/verify", `{"recovery_code":"`+fakeRecoveryCode+`"}`); status != http.StatusOK || body["next"] != "done" {
		t.Fatalf("recovery code = %d %v", status, body)
	}
	replay := h.newBrowser()
	replay.cookies["__Host-mado-login"], replay.loginCSRF = loginCookie, victim.loginCSRF
	if status, body = replay.step("mfa/verify", `{"passcode":"`+fakePasscode+`"}`); status != http.StatusBadRequest || body["code"] != "MADO-0011" {
		t.Errorf("a finished sign-in signed in again: %d %v", status, body)
	}
}

func TestAForgottenPasswordIsResetWithTheLinkThenSignsIn(t *testing.T) {
	h := newHarness(t)
	email := h.addPerson(ids.NewV7(), "user-1")
	b := h.newBrowser()
	b.startSignIn("")
	if status, body := b.step("discover", `{"email":"`+email+`"}`); status != http.StatusOK || body["password_reset"] != true {
		t.Fatalf("discover = %d %v", status, body)
	}
	for _, to := range []string{"nobody@acme.test", email} {
		if status, body := b.step("password-reset", `{"email":"`+to+`"}`); status != http.StatusAccepted || body != nil {
			t.Fatalf("reset of %s = %d %v", to, status, body)
		}
	}
	tokens := h.kagi.readResetTokens(email)
	if len(tokens) != 1 {
		t.Fatalf("links sent = %v", tokens)
	}

	link := h.newBrowser()
	link.startSignIn("")
	checkResetLink(t, link, tokens[0])

	link.step("discover", `{"email":"`+email+`"}`)
	if status, body := link.step("password", `{"password":"secret-user-1-new"}`); status != http.StatusOK || body["next"] != "mfa" {
		t.Fatalf("sign-in with the new password = %d %v", status, body)
	}
	checkNothingLeaked(t, h, "secret-user-1-new", tokens[0])
}

func checkResetLink(t *testing.T, link *browser, token string) {
	t.Helper()
	if status, body := link.step("password-reset/confirm", `{"reset_token":"`+token+`","new_password":"short"}`); status != http.StatusBadRequest || body["code"] != "MADO-0016" {
		t.Fatalf("a short password = %d %v", status, body)
	}
	if status, body := link.step("password-reset/confirm", `{"reset_token":"`+token+`","new_password":"secret-user-1-new"}`); status != http.StatusNoContent {
		t.Fatalf("confirm = %d %v", status, body)
	}
	if status, body := link.step("password-reset/confirm", `{"reset_token":"`+token+`","new_password":"secret-user-1-again"}`); status != http.StatusBadRequest || body["code"] != "MADO-0018" {
		t.Fatalf("the link again = %d %v", status, body)
	}
	status, body, _ := link.call(call{method: http.MethodPost, path: "/bff/sign-in/password-reset/confirm",
		body: `{"reset_token":"x","new_password":"secret-user-1-new"}`, header: map[string]string{"Origin": "https://evil.test", httpapi.CSRFHeader: link.loginCSRF}})
	if status != http.StatusForbidden || body["code"] != "MADO-0003" {
		t.Errorf("from another origin = %d %v", status, body)
	}
}

func TestTheSignInRefusesAReturnOutsideTheConsole(t *testing.T) {
	h := newHarness(t)
	if status := h.newBrowser().startSignIn("https://evil.test"); status != http.StatusBadRequest {
		t.Errorf("status = %d", status)
	}
}

func TestTheOperatorAreaReachesOnlyKagiAndKanri(t *testing.T) {
	h := newHarness(t)
	b := h.newBrowser()
	b.signIn(h.addPerson(h.platform, "operator"), "")
	me, _ := b.readMe()
	if me.Area != "platform" || len(me.Products) != 0 {
		t.Fatalf("me = %+v", me)
	}
	for _, op := range me.Operations {
		if !strings.HasPrefix(op, "kagi.") && !strings.HasPrefix(op, "kanri.") {
			t.Errorf("operator offered %s", op)
		}
	}
	if !slices.Contains(me.Operations, "kanri.listTenants") {
		t.Errorf("operations = %v", me.Operations)
	}
	if status, body, _ := b.call(call{method: http.MethodGet, path: "/api/kura/kura/v1/ledgers"}); status != http.StatusNotFound || body["code"] != "MADO-0004" {
		t.Errorf("operator to kura = %d %v", status, body)
	}
}

func TestTheTenantLifecycleAsksTheOperatorForTheSecondFactor(t *testing.T) {
	h := newHarness(t)
	b := h.newBrowser()
	b.signIn(h.addPerson(h.platform, "operator", "pwd"), "")
	me, _ := b.readMe()
	if me.MFA || !slices.Contains(me.Operations, "kanri.suspendTenant") {
		t.Fatalf("me = %+v", me)
	}
	suspend := "/api/kanri/kanri/v1/tenants/" + ids.NewV7().String() + "/suspend"
	status, body, _ := b.call(call{method: http.MethodPost, path: suspend, body: `{"reason":"request"}`})
	if status != http.StatusUnauthorized || body["code"] != "MADO-0001" {
		t.Fatalf("suspend without mfa = %d %v", status, body)
	}
	again := h.newBrowser()
	again.signIn(h.addPerson(h.platform, "operator-2"), "/ops/tenants")
	if after, _ := again.readMe(); !after.MFA {
		t.Fatalf("after signing in again = %+v", after)
	}
	if status, body, _ = again.call(call{method: http.MethodPost, path: suspend, body: `{"reason":"request"}`}); status >= 300 {
		t.Errorf("suspend with mfa = %d %v", status, body)
	}
}

func TestDisablingThePersonInKagiEndsTheConsoleSession(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "nagare")
	b := h.newBrowser()
	b.signIn(h.addPerson(tenant, "user-1"), "")
	h.kagi.revokeAll()
	if status, body, _ := b.call(call{method: http.MethodGet, path: "/api/nagare/nagare/v1/subscriptions"}); status != http.StatusUnauthorized || body["code"] != "MADO-0002" {
		t.Errorf("after revocation = %d %v", status, body)
	}
	if _, status := b.readMe(); status != http.StatusUnauthorized {
		t.Errorf("me after revocation = %d", status)
	}
}

// The menu changes with the contract: only Kura, only Nagare, both (KUM-129, "Pronto quando").
func TestTheMenuChangesWithTheContract(t *testing.T) {
	h := newHarness(t)
	cases := map[string][]string{"only kura": {"kura"}, "only nagare": {"nagare"}, "both": {"kura", "nagare"}}
	for name, products := range cases {
		t.Run(name, func(t *testing.T) {
			tenant := ids.NewV7()
			setContract(tenant, products...)
			b := h.newBrowser()
			b.signIn(h.addPerson(tenant, "user-1"), "")
			me, _ := b.readMe()
			for _, product := range []string{"kura", "nagare"} {
				offered := slices.ContainsFunc(me.Operations, func(op string) bool { return strings.HasPrefix(op, product+".") })
				if offered != slices.Contains(products, product) {
					t.Errorf("%s offered = %v with contract %v", product, offered, products)
				}
			}
			if !slices.Contains(me.Operations, "kagi.listUsers") {
				t.Error("the organization left the menu")
			}
		})
	}
}

func TestSecurityHeadersAndTheSPA(t *testing.T) {
	h := newHarness(t)
	resp, err := http.Get(h.mado.URL + "/ledger")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	policy := resp.Header.Get("Content-Security-Policy")
	if resp.StatusCode != http.StatusOK || !strings.Contains(policy, "frame-ancestors 'none'") || !strings.Contains(policy, "img-src 'self' data:;") {
		t.Errorf("spa = %d %v", resp.StatusCode, resp.Header)
	}
	resp, err = http.Get(h.mado.URL + "/bff/jwks")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"kty":"EC"`) || strings.Contains(string(body), `"d":`) {
		t.Errorf("jwks = %d %s", resp.StatusCode, body)
	}
}
