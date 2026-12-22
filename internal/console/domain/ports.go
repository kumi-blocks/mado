package domain

import (
	"context"
	"io"
	"net/http"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

type UnitOfWork interface {
	RunInTx(ctx context.Context, fn func(ctx context.Context) error) error
}

type SessionStore interface {
	InsertSession(ctx context.Context, s Session) error
	GetSession(ctx context.Context, idHash []byte) (Session, error)
	// LockSession reads the session for update, so two refreshes of the same session never race (ADR 24, section 4).
	LockSession(ctx context.Context, idHash []byte) (Session, error)
	UpdateRefreshToken(ctx context.Context, idHash []byte, refreshToken string) error
	TouchSession(ctx context.Context, idHash []byte, at time.Time) error
	DeleteSession(ctx context.Context, idHash []byte) error
	GetProductToken(ctx context.Context, idHash []byte, resource string) (ProductToken, bool, error)
	SaveProductToken(ctx context.Context, idHash []byte, t ProductToken) error
	DeleteExpired(ctx context.Context, now time.Time) (int64, error)
}

type SignInFlowStore interface {
	InsertSignInFlow(ctx context.Context, f SignInFlow) error
	GetSignInFlow(ctx context.Context, idHash []byte) (SignInFlow, bool, error)
	// UpdateSignInFlow keeps the email, the stage, Kagi's flow token of the next step and the hash of its SSO state.
	UpdateSignInFlow(ctx context.Context, f SignInFlow) error
	DeleteSignInFlow(ctx context.Context, idHash []byte) error
	DeleteExpiredSignInFlows(ctx context.Context, before time.Time) (int64, error)
}

type CodeExchange struct {
	TenantID     ids.UUID
	Code         string
	CodeVerifier string
	Proof        *auth.ProofSigner
}

type RefreshRequest struct {
	TenantID     ids.UUID
	RefreshToken string
	Resource     string
	Proof        *auth.ProofSigner
}

type TokenSet struct {
	AccessToken  string
	RefreshToken string
	IDToken      string
	Scopes       []string
	ExpiresAt    time.Time
}

// Identity is who signed in, from the ID token, with the authentication methods of the login.
type Identity struct {
	Subject  string
	TenantID ids.UUID
	Name     string
	AMR      []string
}

// IdentityProvider is Kagi: its sign-in API, called as the platform's console client, and its OIDC token endpoint,
// called as the console app of the tenant (ADR 24, sections 2 and 6; ADR 30, points 1 and 3).
type IdentityProvider interface {
	DiscoverSignIn(ctx context.Context, client SignInClient, email string) (SignInMethods, error)
	SignInWithPassword(ctx context.Context, r PasswordSignIn) (SignInStep, error)
	ChangeSignInPassword(ctx context.Context, r FlowStep) (SignInStep, error)
	StartMFASetup(ctx context.Context, r FlowStep) (MFASetup, error)
	ConfirmMFASetup(ctx context.Context, r FlowStep) (SignInStep, error)
	VerifySignInMFA(ctx context.Context, r FlowStep) (SignInStep, error)
	StartSSOSignIn(ctx context.Context, r SSOStart) (SSORedirect, error)
	// FinishSSOSignIn answers the next step after the provider, as after the password; any refusal is ErrLoginFailed.
	FinishSSOSignIn(ctx context.Context, r SSOFinish) (SignInStep, error)
	// RequestPasswordReset asks Kagi to send a reset link; it answers the same for every email.
	RequestPasswordReset(ctx context.Context, client SignInClient, email string) error
	ConfirmPasswordReset(ctx context.Context, r PasswordReset) error
	ExchangeCode(ctx context.Context, c CodeExchange) (TokenSet, error)
	RefreshToken(ctx context.Context, r RefreshRequest) (TokenSet, error)
	RevokeToken(ctx context.Context, tenantID ids.UUID, refreshToken string) error
	VerifyIdentity(ctx context.Context, tokens TokenSet, tenantID ids.UUID, nonce string) (Identity, error)
}

// ProductRequest is one call of the SPA to a product operation, already checked against the contract.
type ProductRequest struct {
	Service  string
	Method   string
	Path     string
	RawQuery string
	Header   http.Header
	Body     io.Reader
	// NeedsMFA asks for the second factor before sending, unless the tenant turned it off or the product is Kagi, which
	// checks it (ADR 24, section 7; ADR 32; ADR 40).
	NeedsMFA   bool
	Operation  string
	Permission string
}

// Upstream sends a request to the public origin of a product, with the token and a fresh DPoP proof.
type Upstream interface {
	Send(ctx context.Context, r ProductRequest, token ProductToken, proof *auth.ProofSigner) (*http.Response, error)
}

// ProductCaller is a call to a product on behalf of a session.
type ProductCaller interface {
	CallProduct(ctx context.Context, s Session, r ProductRequest) (*http.Response, error)
}

// StepUpMarks are Kagi's marks of the scopes that ask for the second factor before the console sends them (ADR 32).
type StepUpMarks interface {
	IsStepUp(ctx context.Context, s Session, scope string) bool
}

// ContractSource answers what the tenant of a session contracted: Kanri in SaaS, the registry file in BYOC.
type ContractSource interface {
	ReadContract(ctx context.Context, s Session) (Contract, error)
}
