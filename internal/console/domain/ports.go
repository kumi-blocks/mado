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

type PendingLoginStore interface {
	InsertPendingLogin(ctx context.Context, p PendingLogin) error
	// TakePendingLogin reads and deletes, so a state is used once.
	TakePendingLogin(ctx context.Context, stateHash []byte) (PendingLogin, bool, error)
	DeleteExpiredLogins(ctx context.Context, before time.Time) (int64, error)
}

type AuthorizeRequest struct {
	TenantID      ids.UUID
	State         string
	Nonce         string
	CodeChallenge string
	ForceLogin    bool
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

type LogoutRequest struct {
	TenantID ids.UUID
	IDToken  string
	State    string
}

// IdentityProvider is Kagi's OIDC, with the console app of each tenant (ADR 24, sections 2 and 6).
type IdentityProvider interface {
	BuildAuthorizeURL(ctx context.Context, r AuthorizeRequest) (string, error)
	ExchangeCode(ctx context.Context, c CodeExchange) (TokenSet, error)
	RefreshToken(ctx context.Context, r RefreshRequest) (TokenSet, error)
	RevokeToken(ctx context.Context, tenantID ids.UUID, refreshToken string) error
	VerifyIdentity(ctx context.Context, tokens TokenSet, tenantID ids.UUID, nonce string) (Identity, error)
	BuildLogoutURL(ctx context.Context, r LogoutRequest) (string, error)
}

// ProductRequest is one call of the SPA to a product operation, already checked against the contract.
type ProductRequest struct {
	Service  string
	Method   string
	Path     string
	RawQuery string
	Header   http.Header
	Body     io.Reader
}

// Upstream sends a request to the public origin of a product, with the token and a fresh DPoP proof.
type Upstream interface {
	Send(ctx context.Context, r ProductRequest, token ProductToken, proof *auth.ProofSigner) (*http.Response, error)
}

// ProductCaller is a call to a product on behalf of a session.
type ProductCaller interface {
	CallProduct(ctx context.Context, s Session, r ProductRequest) (*http.Response, error)
}

// ContractSource answers what the tenant of a session contracted: Kanri in SaaS, the registry file in BYOC.
type ContractSource interface {
	ReadContract(ctx context.Context, s Session) (Contract, error)
}
