package domain

import (
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// SignInStage is where a sign-in on the console's own screen stands (ADR 30).
type SignInStage string

const (
	StageEmail          SignInStage = "email"
	StagePassword       SignInStage = "password"
	StagePasswordChange SignInStage = "password_change"
	StageMFASetup       SignInStage = "mfa_setup"
	StageMFA            SignInStage = "mfa"
	StageDone           SignInStage = "done"
)

// SignInFlow is a sign-in in flight. Only the hash of its id is stored; the id lives in the browser's login cookie.
// Kagi's flow token stays here and never reaches the browser. The DPoP key of the session is born with the flow, so
// Kagi binds the code to its thumbprint and only this flow redeems it (ADR 34, point 1; ADR 31).
type SignInFlow struct {
	IDHash             []byte
	CSRFToken          string
	CodeVerifier       string
	Nonce              string
	ProofKey           []byte
	ProofKeyThumbprint string
	Email              string
	Stage              SignInStage
	FlowToken          string
	ReturnTo           string
	CreatedAt          time.Time
}

func (f SignInFlow) IsExpired(now time.Time) bool { return now.Sub(f.CreatedAt) >= LoginLifetime }

// SignInClient is the browser behind a sign-in, which Kagi limits and audits by (ADR 30, point 4).
type SignInClient struct {
	IP        string
	UserAgent string
}

// SignInMethods is how an email signs in. Kagi answers the same for an unknown email as for a password one.
type SignInMethods struct {
	Password bool
	SSO      *SSOProvider
	Passkey  bool
	// PasswordReset says the installation sends reset links, the same for every email (ADR 30 phase B).
	PasswordReset bool
}

type SSOProvider struct {
	ID          string
	DisplayName string
}

type PasswordSignIn struct {
	Client        SignInClient
	Email         string
	Password      string
	CodeChallenge string
	Nonce         string
	DPoPJkt       string
}

// FlowStep is one step of a sign-in Kagi already started, named by its flow token.
type FlowStep struct {
	Client       SignInClient
	FlowToken    string
	NewPassword  string
	Passcode     string
	RecoveryCode string
}

// SignInStep is Kagi's answer to a step: the next one with its flow token, or the code of a finished sign-in and the
// tenant it is for.
type SignInStep struct {
	Next          SignInStage
	FlowToken     string
	Methods       []string
	Code          string
	TenantID      ids.UUID
	RecoveryCodes []string
}

func (s SignInStep) IsDone() bool { return s.Code != "" }

// PasswordReset sets a new password with the token of a reset link, which the browser read from the link.
type PasswordReset struct {
	Client      SignInClient
	Token       string
	NewPassword string
}

// MFASetup is the TOTP being enrolled: the browser draws the QR code from the otpauth URL.
type MFASetup struct {
	Secret     string
	OTPAuthURL string
}
