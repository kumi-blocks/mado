package domain

import (
	"encoding/base64"
	"encoding/json"
	"net/netip"
	"testing"
)

func TestTheAllowlistAdmitsOnlyItsAddresses(t *testing.T) {
	open := TenantSettings{}
	if !open.AllowsAddress("203.0.113.9") || !open.AllowsAddress("not an address") {
		t.Fatal("without a list every address uses the console")
	}
	listed := TenantSettings{ConsoleAllowlist: []netip.Prefix{netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("2001:db8::/32")}}
	for address, want := range map[string]bool{"198.51.100.7": true, "::ffff:198.51.100.7": true, "2001:db8::1": true,
		"203.0.113.9": false, "": false, "garbage": false} {
		if got := listed.AllowsAddress(address); got != want {
			t.Errorf("AllowsAddress(%q) = %v, want %v", address, got, want)
		}
	}
}

func TestTheTimeZoneDefaultsToSaoPaulo(t *testing.T) {
	if got := (TenantSettings{}).ReadTimeZone(); got != "America/Sao_Paulo" {
		t.Fatalf("time zone = %q", got)
	}
	if got := (TenantSettings{TimeZone: "UTC"}).ReadTimeZone(); got != "UTC" {
		t.Fatalf("time zone = %q", got)
	}
}

func buildToken(t *testing.T, claims map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(claims)
	if err != nil {
		t.Fatal(err)
	}
	return "eyJhbGciOiJFUzI1NiJ9." + base64.RawURLEncoding.EncodeToString(raw) + ".sig"
}

func TestOnlyTheTenantsOptionalPolicyTurnsTheStepUpOff(t *testing.T) {
	for name, tc := range map[string]struct {
		token string
		want  bool
	}{
		"optional":    {buildToken(t, map[string]any{"kumi_mfa": "optional"}), true},
		"required":    {buildToken(t, map[string]any{"kumi_mfa": "required"}), false},
		"no claim":    {buildToken(t, map[string]any{"sub": "u"}), false},
		"not a JWT":   {"opaque", false},
		"bad payload": {"a.!!!.c", false},
	} {
		if got := (ProductToken{AccessToken: tc.token}).IsMFAOptional(); got != tc.want {
			t.Errorf("%s: IsMFAOptional = %v, want %v", name, got, tc.want)
		}
	}
}
