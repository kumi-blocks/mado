package command

import (
	"context"
	"crypto/subtle"
	"log/slog"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// LoginDeps is what signing in needs: the logins in flight, the sessions, Kagi and which tenant is the platform.
type LoginDeps struct {
	UnitOfWork domain.UnitOfWork
	Logins     domain.PendingLoginStore
	Sessions   domain.SessionStore
	Identity   domain.IdentityProvider
	Clock      clock.Clock
	Logger     *slog.Logger
	// PlatformTenantID is the tenant of the Kumi operators; nil in BYOC, where the platform area does not exist.
	PlatformTenantID ids.UUID
}

type StartLoginInput struct {
	TenantID ids.UUID
	ReturnTo string
	// StepUpOf is the session asking for a second factor, which the new login replaces (ADR 24, section 7).
	StepUpOf []byte
}

type StartLoginOutput struct {
	AuthorizeURL string
	State        string
}

type StartLogin struct {
	deps LoginDeps
}

func NewStartLogin(deps LoginDeps) *StartLogin {
	return &StartLogin{deps: deps}
}

// Execute records the login with its PKCE verifier and nonce, and answers where to send the browser.
func (uc *StartLogin) Execute(ctx context.Context, in StartLoginInput) (StartLoginOutput, error) {
	if in.TenantID.IsNil() {
		return StartLoginOutput{}, errs.New(domain.ErrLoginFailed, "the tenant is required")
	}
	returnTo, err := domain.ParseReturnTo(in.ReturnTo)
	if err != nil {
		return StartLoginOutput{}, err
	}
	state, stateHash, err := domain.NewSecret()
	if err != nil {
		return StartLoginOutput{}, err
	}
	verifier, _, err := domain.NewSecret()
	if err != nil {
		return StartLoginOutput{}, err
	}
	nonce, _, err := domain.NewSecret()
	if err != nil {
		return StartLoginOutput{}, err
	}
	err = uc.deps.Logins.InsertPendingLogin(ctx, domain.PendingLogin{StateHash: stateHash, CodeVerifier: verifier, Nonce: nonce,
		TenantID: in.TenantID, ReturnTo: returnTo, StepUpOf: in.StepUpOf, CreatedAt: uc.deps.Clock.Now()})
	if err != nil {
		return StartLoginOutput{}, err
	}
	url, err := uc.deps.Identity.BuildAuthorizeURL(ctx, domain.AuthorizeRequest{TenantID: in.TenantID, State: state, Nonce: nonce,
		CodeChallenge: domain.BuildCodeChallenge(verifier), ForceLogin: in.StepUpOf != nil})
	if err != nil {
		return StartLoginOutput{}, err
	}
	return StartLoginOutput{AuthorizeURL: url, State: state}, nil
}

type FinishLoginInput struct {
	State       string
	CookieState string
	Code        string
}

type FinishLoginOutput struct {
	Session  domain.Session
	ReturnTo string
}

type FinishLogin struct {
	deps LoginDeps
}

func NewFinishLogin(deps LoginDeps) *FinishLogin {
	return &FinishLogin{deps: deps}
}

// Execute takes the login back from Kagi: the state must be the one of the browser's cookie, the code is exchanged
// with a proof of a key made for this session, and the session id is new even on a step-up.
func (uc *FinishLogin) Execute(ctx context.Context, in FinishLoginInput) (FinishLoginOutput, error) {
	if in.State == "" || in.Code == "" || subtle.ConstantTimeCompare([]byte(in.State), []byte(in.CookieState)) != 1 {
		return FinishLoginOutput{}, errs.New(domain.ErrLoginFailed, "the sign-in did not start in this browser")
	}
	now := uc.deps.Clock.Now()
	pending, ok, err := uc.deps.Logins.TakePendingLogin(ctx, domain.HashSecret(in.State))
	if err != nil {
		return FinishLoginOutput{}, err
	}
	if !ok || pending.IsExpired(now) {
		return FinishLoginOutput{}, errs.New(domain.ErrLoginFailed, "the sign-in expired, start again")
	}
	who, tokens, key, err := uc.authenticate(ctx, pending, in.Code)
	if err != nil {
		return FinishLoginOutput{}, err
	}
	session, err := uc.buildSession(who, tokens, key, now)
	if err != nil {
		return FinishLoginOutput{}, err
	}
	err = uc.deps.UnitOfWork.RunInTx(ctx, func(ctx context.Context) error {
		if pending.StepUpOf != nil {
			if replaceErr := uc.replaceSession(ctx, pending.StepUpOf, &session); replaceErr != nil {
				return replaceErr
			}
		}
		return uc.deps.Sessions.InsertSession(ctx, session)
	})
	if err != nil {
		return FinishLoginOutput{}, err
	}
	return FinishLoginOutput{Session: session, ReturnTo: pending.ReturnTo}, nil
}

type sessionKey struct {
	encoded    []byte
	thumbprint string
}

// authenticate exchanges the code with a proof of a key made for this session and checks who signed in.
func (uc *FinishLogin) authenticate(ctx context.Context, pending domain.PendingLogin, code string) (domain.Identity, domain.TokenSet, sessionKey, error) {
	key, err := auth.GenerateProofKey()
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	proof, err := auth.NewProofSigner(key)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	tokens, err := uc.deps.Identity.ExchangeCode(ctx, domain.CodeExchange{TenantID: pending.TenantID, Code: code,
		CodeVerifier: pending.CodeVerifier, Proof: proof})
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	who, err := uc.deps.Identity.VerifyIdentity(ctx, tokens, pending.TenantID, pending.Nonce)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	encoded, err := auth.EncodeProofKey(key)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	return who, tokens, sessionKey{encoded: encoded, thumbprint: proof.ReadThumbprint()}, nil
}

func (uc *FinishLogin) buildSession(who domain.Identity, tokens domain.TokenSet, key sessionKey, now time.Time) (domain.Session, error) {
	id, idHash, err := domain.NewSecret()
	if err != nil {
		return domain.Session{}, err
	}
	csrf, _, err := domain.NewSecret()
	if err != nil {
		return domain.Session{}, err
	}
	area := domain.AreaTenant
	if !uc.deps.PlatformTenantID.IsNil() && who.TenantID == uc.deps.PlatformTenantID {
		area = domain.AreaPlatform
	}
	return domain.Session{ID: id, IDHash: idHash, TenantID: who.TenantID, Area: area, Subject: who.Subject, DisplayName: who.Name,
		AMR: who.AMR, CSRFToken: csrf, ProofKey: key.encoded, ProofKeyThumbprint: key.thumbprint, RefreshToken: tokens.RefreshToken,
		IDToken: tokens.IDToken, CreatedAt: now, LastSeenAt: now, ExpiresAt: now.Add(domain.AbsoluteLifetime)}, nil
}

// replaceSession ends the session that asked for the step-up. The new one keeps its 8 h, counted from the first login,
// when it is the same person in the same tenant.
func (uc *FinishLogin) replaceSession(ctx context.Context, oldHash []byte, session *domain.Session) error {
	old, err := uc.deps.Sessions.LockSession(ctx, oldHash)
	if err != nil {
		if errs.HasCode(err, domain.ErrSessionRequired) {
			return nil
		}
		return err
	}
	if old.Subject == session.Subject && old.TenantID == session.TenantID {
		session.CreatedAt, session.ExpiresAt = old.CreatedAt, old.ExpiresAt
	}
	return uc.deps.Sessions.DeleteSession(ctx, oldHash)
}
