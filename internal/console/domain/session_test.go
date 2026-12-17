package domain

import (
	"testing"
	"time"
)

func TestParseReturnToKeepsTheLoginInsideTheConsole(t *testing.T) {
	for _, ok := range []string{"", "/", "/t/0199/ledger?x=1"} {
		if _, err := ParseReturnTo(ok); err != nil {
			t.Errorf("ParseReturnTo(%q) = %v", ok, err)
		}
	}
	for _, bad := range []string{"https://evil.test", "//evil.test", "/\\evil.test", "ledger", "/a\r\nSet-Cookie: x"} {
		if _, err := ParseReturnTo(bad); err == nil {
			t.Errorf("ParseReturnTo(%q) accepted", bad)
		}
	}
}

func TestASessionEndsAfterEightHoursOrThirtyIdleMinutes(t *testing.T) {
	start := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	s := Session{CreatedAt: start, LastSeenAt: start, ExpiresAt: start.Add(AbsoluteLifetime)}
	if !s.IsLive(start.Add(29 * time.Minute)) {
		t.Error("dead before 30 idle minutes")
	}
	if s.IsLive(start.Add(30 * time.Minute)) {
		t.Error("live after 30 idle minutes")
	}
	s.LastSeenAt = start.Add(8*time.Hour - time.Minute)
	if s.IsLive(start.Add(8 * time.Hour)) {
		t.Error("live after 8 h")
	}
}

func TestHasMFAReadsTheAMR(t *testing.T) {
	if (Session{AMR: []string{"pwd"}}).HasMFA() {
		t.Error("pwd alone is MFA")
	}
	if !(Session{AMR: []string{"pwd", "otp", "mfa"}}).HasMFA() {
		t.Error("mfa not seen")
	}
}

func TestSecretsAreUniqueAndHashed(t *testing.T) {
	a, hashA, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	b, _, _ := NewSecret()
	if a == b || len(a) != 43 || string(HashSecret(a)) != string(hashA) {
		t.Errorf("a=%q b=%q", a, b)
	}
}

func TestTheCodeChallengeIsS256(t *testing.T) {
	if got := BuildCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"); got != "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" {
		t.Errorf("challenge = %s", got)
	}
}
