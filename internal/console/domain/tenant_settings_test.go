package domain

import (
	"encoding/base64"
	"encoding/json"
	"testing"
)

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
