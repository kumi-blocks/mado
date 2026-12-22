//go:build integration

package integration

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/httpapi"
)

// With the tenant's second factor off, the sign-in asks for no code and money goes without a step-up (ADR 32).
func TestWithTheSecondFactorOffTheSignInAndMoneyAskForNoCode(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	h.kagi.turnMFAOff(tenant)
	email := h.addPerson(tenant, "user-3", "pwd")
	b := h.newBrowser()
	if status := b.startSignIn(""); status != http.StatusOK {
		t.Fatalf("start = %d", status)
	}
	b.step("discover", toJSONString(map[string]string{"email": email}))
	if status, body := b.step("password", toJSONString(map[string]string{"password": "secret-user-3"})); status != http.StatusOK || body["next"] != "done" {
		t.Fatalf("password = %d %v", status, body)
	}
	me, _ := b.readMe()
	if me.MFA || me.MFARequired || !slices.Contains(me.Operations, "kura.createTransaction") {
		t.Fatalf("me = %+v", me)
	}
	if len(me.Products) != 1 || me.Products[0].Name != "kura" || !slices.ContainsFunc(me.Extensions, func(e httpapi.ExtensionBody) bool {
		return e.Name == "nagare" && e.Installed && !e.Enabled
	}) {
		t.Errorf("products = %+v, extensions = %+v, want only kura, and nagare off", me.Products, me.Extensions)
	}
	if status, body, _ := b.call(call{method: http.MethodPost, path: createTransaction, body: `{}`}); status != http.StatusCreated {
		t.Fatalf("money with the second factor off = %d %v", status, body)
	}
}

// Kagi applies the tenant's IP allowlist at every renewal of a token, against the address the console names in
// X-Forwarded-For; the console answers MADO-0017 when Kagi refuses (ADR 32, point 5). The time zone and the brand
// come from Kagi with the person's own token.
func TestAnAddressOutsideTheTenantsAllowlistIsRefused(t *testing.T) {
	h := newHarness(t)
	refused, allowed := ids.NewV7(), ids.NewV7()
	setContract(refused, "nagare")
	setContract(allowed, "nagare")
	h.kagi.setAllowlist(refused, "198.51.100.0/24")
	h.kagi.setAllowlist(allowed, "127.0.0.0/8", "::1/128")
	setTenantLook(allowed, "/v1/system-settings", map[string]any{"time_zone": "UTC"})
	setTenantLook(allowed, "/v1/branding", map[string]any{"display_name": "Acme", "logo": map[string]any{"version": "abc123"}})

	outside := h.newBrowser()
	outside.signIn(h.addPerson(refused, "user-5"), "")
	if status, body, _ := outside.call(call{method: http.MethodGet, path: "/api/nagare/nagare/v1/subscriptions"}); status != http.StatusForbidden || body["code"] != "MADO-0017" {
		t.Fatalf("product call from outside the list = %d %v", status, body)
	}
	if _, status := outside.readMe(); status != http.StatusForbidden {
		t.Fatalf("me from outside the list = %d", status)
	}

	inside := h.newBrowser()
	inside.signIn(h.addPerson(allowed, "user-6"), "")
	me, status := inside.readMe()
	if status != http.StatusOK || me.TimeZone != "UTC" || me.Brand.DisplayName != "Acme" || me.Brand.LogoURL != "/api/kagi/v1/branding/logo/light?v=abc123" {
		t.Fatalf("me inside the list = %d %+v", status, me)
	}
	if !slices.ContainsFunc(h.kagi.readTokenIPs(), func(ip string) bool { return ip == "127.0.0.1" || ip == "::1" }) {
		t.Fatalf("the token renewals do not name the browser's address: %v", h.kagi.readTokenIPs())
	}
}

// With the second factor off, a product's challenge with max_age is a step-up the person can pass: the sign-in it
// leads to asks the code, and the call then goes through (ADR 40).
func TestAChallengeWithMaxAgeAsksTheSecondFactorAlsoWhereItIsOff(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	h.kagi.turnMFAOff(tenant)
	email := h.addPerson(tenant, "user-7", "pwd")
	b := h.newBrowser()
	b.startSignIn("")
	b.step("discover", toJSONString(map[string]string{"email": email}))
	if status, body := b.step("password", `{"password":"secret-user-7"}`); status != http.StatusOK || body["next"] != "done" {
		t.Fatalf("password = %d %v", status, body)
	}
	b.readMe()
	change := call{method: http.MethodPut, path: "/api/kanri/kanri/v1/tenants/" + tenant.String() + "/contract", body: `{}`}
	status, body, header := b.call(change)
	if status != http.StatusUnauthorized || body["code"] != "MADO-0001" || !strings.Contains(header.Get("WWW-Authenticate"), "max_age=600") {
		t.Fatalf("without a second factor = %d %v %v", status, body, header)
	}

	again := h.newBrowser()
	if status = again.openSignIn(url.Values{"return_to": {"/ops/tenants"}, "step_up": {"true"}}); status != http.StatusOK {
		t.Fatalf("start = %d", status)
	}
	again.step("discover", toJSONString(map[string]string{"email": email}))
	if status, body = again.step("password", `{"password":"secret-user-7"}`); status != http.StatusOK || body["next"] != "mfa" {
		t.Fatalf("password of a step-up = %d %v", status, body)
	}
	if status, body = again.step("mfa/verify", toJSONString(map[string]string{"passcode": fakePasscode})); status != http.StatusOK || body["return_to"] != "/ops/tenants" {
		t.Fatalf("code of a step-up = %d %v", status, body)
	}
	again.readMe()
	if status, body, _ = again.call(change); status != http.StatusOK {
		t.Fatalf("after the step-up = %d %v", status, body)
	}
}
