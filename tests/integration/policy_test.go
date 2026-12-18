//go:build integration

package integration

import (
	"net/http"
	"slices"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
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
	if status, body, _ := b.call(call{method: http.MethodPost, path: createTransaction, body: `{}`}); status != http.StatusCreated {
		t.Fatalf("money with the second factor off = %d %v", status, body)
	}
}

// A tenant that keeps the second factor on still asks for the step-up before money, and says so in /bff/me.
func TestTheSecondFactorStaysOnByDefault(t *testing.T) {
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura")
	b := h.newBrowser()
	b.signIn(h.addPerson(tenant, "user-4"), "")
	me, _ := b.readMe()
	if !me.MFA || !me.MFARequired || me.TimeZone != "America/Sao_Paulo" {
		t.Fatalf("me = %+v", me)
	}
	if !slices.Contains(me.Scopes, "kura:transactions:write") || !slices.Contains(me.Scopes, "kagi:users:read") {
		t.Fatalf("scopes = %v", me.Scopes)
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
