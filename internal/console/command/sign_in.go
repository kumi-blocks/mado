package command

import (
	"context"
	"log/slog"
	"net/mail"
	"slices"
	"strings"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// LoginDeps is what signing in needs: the sign-ins in flight, the sessions, Kagi and which tenant is the platform.
type LoginDeps struct {
	UnitOfWork domain.UnitOfWork
	Flows      domain.SignInFlowStore
	Sessions   domain.SessionStore
	Identity   domain.IdentityProvider
	Clock      clock.Clock
	Logger     *slog.Logger
	// PlatformTenantID is the tenant of the Kumi operators; nil in BYOC, where the platform area does not exist.
	PlatformTenantID ids.UUID
}

type StartSignInInput struct {
	ReturnTo string
	// StepUp says a product's challenge asked for this sign-in (ADR 40).
	StepUp bool
}

type StartSignInOutput struct {
	FlowID    string
	CSRFToken string
}

type StartSignIn struct {
	deps LoginDeps
}

func NewStartSignIn(deps LoginDeps) *StartSignIn {
	return &StartSignIn{deps: deps}
}

// Execute records a sign-in with its PKCE verifier, its nonce, the DPoP key of the session to be and the CSRF token
// its steps must carry. The browser keeps only the flow id, in the login cookie.
func (uc *StartSignIn) Execute(ctx context.Context, in StartSignInInput) (StartSignInOutput, error) {
	returnTo, err := domain.ParseReturnTo(in.ReturnTo)
	if err != nil {
		return StartSignInOutput{}, err
	}
	id, idHash, err := domain.NewSecret()
	if err != nil {
		return StartSignInOutput{}, err
	}
	csrf, _, err := domain.NewSecret()
	if err != nil {
		return StartSignInOutput{}, err
	}
	verifier, _, err := domain.NewSecret()
	if err != nil {
		return StartSignInOutput{}, err
	}
	nonce, _, err := domain.NewSecret()
	if err != nil {
		return StartSignInOutput{}, err
	}
	key, err := generateSessionKey()
	if err != nil {
		return StartSignInOutput{}, err
	}
	flow := domain.SignInFlow{IDHash: idHash, CSRFToken: csrf, CodeVerifier: verifier, Nonce: nonce, ProofKey: key.encoded,
		ProofKeyThumbprint: key.thumbprint, Stage: domain.StageEmail, ReturnTo: returnTo, StepUp: in.StepUp, CreatedAt: uc.deps.Clock.Now()}
	if err = uc.deps.Flows.InsertSignInFlow(ctx, flow); err != nil {
		return StartSignInOutput{}, err
	}
	return StartSignInOutput{FlowID: id, CSRFToken: csrf}, nil
}

type DiscoverSignInInput struct {
	Flow   domain.SignInFlow
	Client domain.SignInClient
	Email  string
}

type DiscoverSignIn struct {
	deps LoginDeps
}

func NewDiscoverSignIn(deps LoginDeps) *DiscoverSignIn {
	return &DiscoverSignIn{deps: deps}
}

// Execute asks Kagi how the email signs in and keeps the email for the next step. Typing another email starts the
// sign-in over from the password.
func (uc *DiscoverSignIn) Execute(ctx context.Context, in DiscoverSignInInput) (domain.SignInMethods, error) {
	email := strings.TrimSpace(in.Email)
	if _, err := mail.ParseAddress(email); err != nil {
		return domain.SignInMethods{}, errs.New(domain.ErrLoginFailed, "the email is not valid")
	}
	methods, err := uc.deps.Identity.DiscoverSignIn(ctx, in.Client, email)
	if err != nil {
		return domain.SignInMethods{}, err
	}
	flow := in.Flow
	flow.Email, flow.Stage, flow.FlowToken, flow.SSOStateHash = email, domain.StagePassword, "", nil
	if err = uc.deps.Flows.UpdateSignInFlow(ctx, flow); err != nil {
		return domain.SignInMethods{}, err
	}
	return methods, nil
}

type SubmitPasswordInput struct {
	Flow     domain.SignInFlow
	Client   domain.SignInClient
	Password string
}

// SignInResult is what the browser learns of a step: the next one, or the session when the sign-in is done.
// The recovery codes come once, right after the second factor is enrolled.
type SignInResult struct {
	Next          domain.SignInStage
	Methods       []string
	RecoveryCodes []string
	Session       *domain.Session
	ReturnTo      string
}

type SubmitPassword struct {
	deps LoginDeps
}

func NewSubmitPassword(deps LoginDeps) *SubmitPassword {
	return &SubmitPassword{deps: deps}
}

// Execute sends the email and the password to Kagi with the flow's PKCE challenge, nonce and DPoP thumbprint. The
// password goes straight to Kagi and is kept nowhere (ADR 30, point 4). A person back from the provider's page may
// still use the password, such as the emergency access (ADR 34, point 4).
func (uc *SubmitPassword) Execute(ctx context.Context, in SubmitPasswordInput) (SignInResult, error) {
	if in.Flow.Email == "" || (in.Flow.Stage != domain.StagePassword && in.Flow.Stage != domain.StageSSO) {
		return SignInResult{}, errs.New(domain.ErrSignInExpired, "type the email first")
	}
	if in.Password == "" {
		return SignInResult{}, errs.New(domain.ErrLoginFailed, "the password is required")
	}
	step, err := uc.deps.Identity.SignInWithPassword(ctx, domain.PasswordSignIn{Client: in.Client, Email: in.Flow.Email,
		Password: in.Password, CodeChallenge: domain.BuildCodeChallenge(in.Flow.CodeVerifier), Nonce: in.Flow.Nonce,
		DPoPJkt: in.Flow.ProofKeyThumbprint, StepUp: in.Flow.StepUp})
	if err != nil {
		return SignInResult{}, err
	}
	return advance(ctx, uc.deps, in.Flow, step)
}

type FlowStepInput struct {
	Flow         domain.SignInFlow
	Client       domain.SignInClient
	NewPassword  string
	Passcode     string
	RecoveryCode string
}

func (in FlowStepInput) buildStep() domain.FlowStep {
	return domain.FlowStep{Client: in.Client, FlowToken: in.Flow.FlowToken, NewPassword: in.NewPassword,
		Passcode: strings.TrimSpace(in.Passcode), RecoveryCode: strings.TrimSpace(in.RecoveryCode)}
}

type ChangePassword struct {
	deps LoginDeps
}

func NewChangePassword(deps LoginDeps) *ChangePassword {
	return &ChangePassword{deps: deps}
}

// Execute replaces the temporary password before the second factor is enrolled, so whoever knew the temporary one
// cannot enroll an authenticator of their own (ADR 30, point 1).
func (uc *ChangePassword) Execute(ctx context.Context, in FlowStepInput) (SignInResult, error) {
	if err := checkStage(in.Flow, domain.StagePasswordChange); err != nil {
		return SignInResult{}, err
	}
	if in.NewPassword == "" {
		return SignInResult{}, errs.New(domain.ErrPasswordRejected, "the new password is required")
	}
	step, err := uc.deps.Identity.ChangeSignInPassword(ctx, in.buildStep())
	if err != nil {
		return SignInResult{}, forgetExpired(ctx, uc.deps, in.Flow, err)
	}
	return advance(ctx, uc.deps, in.Flow, step)
}

type SetUpMFA struct {
	deps LoginDeps
}

func NewSetUpMFA(deps LoginDeps) *SetUpMFA {
	return &SetUpMFA{deps: deps}
}

// Execute asks Kagi for a TOTP to enroll. The secret stays in Kagi's flow; the console only passes it to the browser.
func (uc *SetUpMFA) Execute(ctx context.Context, in FlowStepInput) (domain.MFASetup, error) {
	if err := checkStage(in.Flow, domain.StageMFASetup); err != nil {
		return domain.MFASetup{}, err
	}
	setup, err := uc.deps.Identity.StartMFASetup(ctx, in.buildStep())
	if err != nil {
		return domain.MFASetup{}, forgetExpired(ctx, uc.deps, in.Flow, err)
	}
	return setup, nil
}

type ConfirmMFA struct {
	deps LoginDeps
}

func NewConfirmMFA(deps LoginDeps) *ConfirmMFA {
	return &ConfirmMFA{deps: deps}
}

// Execute confirms the enrolled TOTP with its first code, which finishes the sign-in.
func (uc *ConfirmMFA) Execute(ctx context.Context, in FlowStepInput) (SignInResult, error) {
	if err := checkStage(in.Flow, domain.StageMFASetup); err != nil {
		return SignInResult{}, err
	}
	if strings.TrimSpace(in.Passcode) == "" {
		return SignInResult{}, errs.New(domain.ErrMFAFailed, "the code is required")
	}
	step, err := uc.deps.Identity.ConfirmMFASetup(ctx, in.buildStep())
	if err != nil {
		return SignInResult{}, forgetExpired(ctx, uc.deps, in.Flow, err)
	}
	return advance(ctx, uc.deps, in.Flow, step)
}

type VerifyMFA struct {
	deps LoginDeps
}

func NewVerifyMFA(deps LoginDeps) *VerifyMFA {
	return &VerifyMFA{deps: deps}
}

// Execute checks the code of the authenticator, or a recovery code, which finishes the sign-in.
func (uc *VerifyMFA) Execute(ctx context.Context, in FlowStepInput) (SignInResult, error) {
	if err := checkStage(in.Flow, domain.StageMFA); err != nil {
		return SignInResult{}, err
	}
	step := in.buildStep()
	if (step.Passcode == "") == (step.RecoveryCode == "") {
		return SignInResult{}, errs.New(domain.ErrMFAFailed, "send either the code or a recovery code")
	}
	answer, err := uc.deps.Identity.VerifySignInMFA(ctx, step)
	if err != nil {
		return SignInResult{}, forgetExpired(ctx, uc.deps, in.Flow, err)
	}
	return advance(ctx, uc.deps, in.Flow, answer)
}

func checkStage(flow domain.SignInFlow, want domain.SignInStage) error {
	if flow.Stage != want || flow.FlowToken == "" {
		return errs.New(domain.ErrSignInExpired, "this step is not the one the sign-in is at")
	}
	return nil
}

// forgetExpired drops a flow Kagi no longer knows, so the browser starts over.
func forgetExpired(ctx context.Context, deps LoginDeps, flow domain.SignInFlow, err error) error {
	if errs.HasCode(err, domain.ErrSignInExpired) {
		if deleteErr := deps.Flows.DeleteSignInFlow(ctx, flow.IDHash); deleteErr != nil {
			deps.Logger.WarnContext(ctx, "delete an expired sign-in", "error", deleteErr)
		}
	}
	return err
}

// advance keeps the next step of the flow or, with Kagi's code, finishes the sign-in.
func advance(ctx context.Context, deps LoginDeps, flow domain.SignInFlow, step domain.SignInStep) (SignInResult, error) {
	if step.IsDone() {
		return finish(ctx, deps, flow, step)
	}
	if !slices.Contains([]domain.SignInStage{domain.StagePasswordChange, domain.StageMFASetup, domain.StageMFA}, step.Next) {
		return SignInResult{}, errs.New(domain.ErrProductUnavailable, "Kagi answered an unknown sign-in step: "+string(step.Next))
	}
	flow.Stage = step.Next
	if step.FlowToken != "" {
		flow.FlowToken = step.FlowToken
	}
	if err := deps.Flows.UpdateSignInFlow(ctx, flow); err != nil {
		return SignInResult{}, err
	}
	return SignInResult{Next: step.Next, Methods: step.Methods}, nil
}

// finish exchanges the code with a proof of the flow's key, which becomes the session's, checks who signed in and
// opens the session. The flow is gone after it, so its code is spent once.
func finish(ctx context.Context, deps LoginDeps, flow domain.SignInFlow, step domain.SignInStep) (SignInResult, error) {
	if step.TenantID.IsNil() {
		return SignInResult{}, errs.New(domain.ErrLoginFailed, "Kagi answered a code without its console app")
	}
	who, tokens, key, err := authenticate(ctx, deps, flow, step)
	if err != nil {
		return SignInResult{}, err
	}
	session, err := buildSession(deps, flow, who, tokens, key, deps.Clock.Now())
	if err != nil {
		return SignInResult{}, err
	}
	err = deps.UnitOfWork.RunInTx(ctx, func(ctx context.Context) error {
		if deleteErr := deps.Flows.DeleteSignInFlow(ctx, flow.IDHash); deleteErr != nil {
			return deleteErr
		}
		return deps.Sessions.InsertSession(ctx, session)
	})
	if err != nil {
		return SignInResult{}, err
	}
	return SignInResult{Next: domain.StageDone, RecoveryCodes: step.RecoveryCodes, Session: &session, ReturnTo: flow.ReturnTo}, nil
}

type sessionKey struct {
	encoded    []byte
	thumbprint string
}

func generateSessionKey() (sessionKey, error) {
	key, err := auth.GenerateProofKey()
	if err != nil {
		return sessionKey{}, err
	}
	proof, err := auth.NewProofSigner(key)
	if err != nil {
		return sessionKey{}, err
	}
	encoded, err := auth.EncodeProofKey(key)
	if err != nil {
		return sessionKey{}, err
	}
	return sessionKey{encoded: encoded, thumbprint: proof.ReadThumbprint()}, nil
}

func authenticate(ctx context.Context, deps LoginDeps, flow domain.SignInFlow, step domain.SignInStep) (domain.Identity, domain.TokenSet, sessionKey, error) {
	key, err := auth.DecodeProofKey(flow.ProofKey)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	proof, err := auth.NewProofSigner(key)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	tokens, err := deps.Identity.ExchangeCode(ctx, domain.CodeExchange{TenantID: step.TenantID, Code: step.Code,
		CodeVerifier: flow.CodeVerifier, Proof: proof})
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	who, err := deps.Identity.VerifyIdentity(ctx, tokens, step.TenantID, flow.Nonce)
	if err != nil {
		return domain.Identity{}, domain.TokenSet{}, sessionKey{}, err
	}
	return who, tokens, sessionKey{encoded: flow.ProofKey, thumbprint: proof.ReadThumbprint()}, nil
}

func buildSession(deps LoginDeps, flow domain.SignInFlow, who domain.Identity, tokens domain.TokenSet, key sessionKey, now time.Time) (domain.Session, error) {
	id, idHash, err := domain.NewSecret()
	if err != nil {
		return domain.Session{}, err
	}
	csrf, _, err := domain.NewSecret()
	if err != nil {
		return domain.Session{}, err
	}
	area := domain.AreaTenant
	if !deps.PlatformTenantID.IsNil() && who.TenantID == deps.PlatformTenantID {
		area = domain.AreaPlatform
	}
	return domain.Session{ID: id, IDHash: idHash, TenantID: who.TenantID, Area: area, Subject: who.Subject, DisplayName: who.Name,
		Email: flow.Email, AMR: who.AMR, CSRFToken: csrf, ProofKey: key.encoded, ProofKeyThumbprint: key.thumbprint,
		RefreshToken: tokens.RefreshToken, IDToken: tokens.IDToken, CreatedAt: now, LastSeenAt: now,
		ExpiresAt: now.Add(domain.AbsoluteLifetime)}, nil
}
