//go:build integration

package integration

import (
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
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
	if landed := b.login("tenant=" + tenant.String()); landed != h.mado.URL+"/t/"+tenant.String() {
		t.Fatalf("landed on %s", landed)
	}
	if _, ok := b.cookies["__Host-mado"]; !ok {
		t.Fatal("no session cookie")
	}
	if b.cookies["mado_last_tenant"] != tenant.String() {
		t.Errorf("last tenant cookie = %q", b.cookies["mado_last_tenant"])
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

	checkLogout(t, h, b, tenant)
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

func checkLogout(t *testing.T, h *harness, b *browser, tenant ids.UUID) {
	t.Helper()
	status, body, _ := b.call(call{method: http.MethodPost, path: "/bff/logout"})
	logoutURL, _ := body["logout_url"].(string)
	if status != http.StatusOK || !strings.HasPrefix(logoutURL, h.kagi.URL()+"/api/logout?") {
		t.Fatalf("logout = %d %v", status, body)
	}
	q := readQuery(t, logoutURL)
	if q.Get("post_logout_redirect_uri") != h.mado.URL+"/" || q.Get("client_id") != tenant.String()+".console" || q.Get("id_token_hint") == "" {
		t.Errorf("logout query = %v", q)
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
	b.login("tenant=" + tenant.String())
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
	b.login("tenant=" + tenant.String())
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

func TestMoneyWithoutTheSecondFactorAsksForTheStepUp(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	h.kagi.setNextLogin("user-2", "pwd")
	b := h.newBrowser()
	b.login("tenant=" + tenant.String())
	before, _ := b.readMe()
	if before.MFA || slices.Contains(before.Operations, "kura.createTransaction") {
		t.Fatalf("a session without mfa is offered money: %+v", before)
	}
	status, body, _ := b.call(call{method: http.MethodPost, path: createTransaction, body: `{}`})
	if status != http.StatusUnauthorized || body["code"] != "MADO-0001" {
		t.Fatalf("money without mfa = %d %v", status, body)
	}
	oldSession := b.cookies["__Host-mado"]

	h.kagi.setNextLogin("user-2", "pwd", "otp", "mfa")
	landed := b.login("step_up=1&return_to=" + "/t/" + tenant.String() + "/ledger/transactions")
	if landed != h.mado.URL+"/t/"+tenant.String()+"/ledger/transactions" {
		t.Errorf("landed on %s", landed)
	}
	if prompts := h.kagi.readPrompts(); prompts[len(prompts)-1] != "login" {
		t.Errorf("step-up prompts = %v", prompts)
	}
	if b.cookies["__Host-mado"] == oldSession {
		t.Fatal("the session id survived the step-up")
	}
	after, _ := b.readMe()
	if !after.MFA || !after.ExpiresAt.Equal(before.ExpiresAt) {
		t.Errorf("after step-up = %+v, want mfa and the same end %v", after, before.ExpiresAt)
	}
	if status, _, _ = b.call(call{method: http.MethodPost, path: createTransaction, body: `{}`}); status != http.StatusCreated {
		t.Errorf("money after step-up = %d", status)
	}
	stale := h.newBrowser()
	stale.cookies["__Host-mado"] = oldSession
	if _, status = stale.readMe(); status != http.StatusUnauthorized {
		t.Errorf("old session = %d", status)
	}
}

func TestTwoTabsRenewingAtOnceSpendTheRefreshTokenOnce(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "nagare")
	b := h.newBrowser()
	b.login("tenant=" + tenant.String())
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

func TestACallbackFromAnotherBrowserIsRefused(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	victim := h.newBrowser()
	authorize := victim.visit(h.mado.URL + "/bff/login?tenant=" + tenant.String())
	callback := victim.visit(authorize)
	attacker := h.newBrowser()
	landed := attacker.visit(callback)
	if landed != h.mado.URL+"/?login_error=login_failed" {
		t.Errorf("landed on %s", landed)
	}
	if _, ok := attacker.cookies["__Host-mado"]; ok {
		t.Error("the attacker got a session")
	}
	loginCookie := victim.cookies["__Host-mado-login"]
	if landed = victim.visit(callback); landed != h.mado.URL+"/t/"+tenant.String() {
		t.Errorf("the browser that started the login landed on %s", landed)
	}
	replay := h.newBrowser()
	replay.cookies["__Host-mado-login"] = loginCookie
	if landed = replay.visit(callback); landed != h.mado.URL+"/?login_error=login_failed" {
		t.Errorf("a used state signed in again: %s", landed)
	}
}

func TestTheLoginRefusesAReturnOutsideTheConsole(t *testing.T) {
	h := newHarness(t)
	b := h.newBrowser()
	resp := b.get(h.mado.URL + "/bff/login?tenant=" + ids.NewV7().String() + "&return_to=https://evil.test")
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("status = %d", resp.StatusCode)
	}
}

func TestTheOperatorAreaReachesOnlyKagiAndKanri(t *testing.T) {
	h := newHarness(t)
	b := h.newBrowser()
	b.login("tenant=" + h.platform.String())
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
	h.kagi.setNextLogin("operator", "pwd")
	b := h.newBrowser()
	b.login("tenant=" + h.platform.String())
	me, _ := b.readMe()
	if me.MFA || !slices.Contains(me.Operations, "kanri.suspendTenant") {
		t.Fatalf("me = %+v", me)
	}
	suspend := "/api/kanri/kanri/v1/tenants/" + ids.NewV7().String() + "/suspend"
	status, body, _ := b.call(call{method: http.MethodPost, path: suspend, body: `{"reason":"request"}`})
	if status != http.StatusUnauthorized || body["code"] != "MADO-0001" {
		t.Fatalf("suspend without mfa = %d %v", status, body)
	}
	h.kagi.setNextLogin("operator", "pwd", "otp", "mfa")
	b.login("step_up=1&return_to=/t/" + h.platform.String() + "/ops/tenants")
	if after, _ := b.readMe(); !after.MFA {
		t.Fatalf("after step-up = %+v", after)
	}
	if status, body, _ = b.call(call{method: http.MethodPost, path: suspend, body: `{"reason":"request"}`}); status >= 300 {
		t.Errorf("suspend after step-up = %d %v", status, body)
	}
}

func TestDisablingThePersonInKagiEndsTheConsoleSession(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "nagare")
	b := h.newBrowser()
	b.login("tenant=" + tenant.String())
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
			b.login("tenant=" + tenant.String())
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
	resp, err := http.Get(h.mado.URL + "/t/x/ledger")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Security-Policy"), "frame-ancestors 'none'") {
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
