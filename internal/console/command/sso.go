package command

import (
	"context"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type StartSSOSignInInput struct {
	Flow   domain.SignInFlow
	Client domain.SignInClient
}

type StartSSOSignIn struct {
	deps LoginDeps
}

func NewStartSSOSignIn(deps LoginDeps) *StartSSOSignIn {
	return &StartSSOSignIn{deps: deps}
}

// Execute asks Kagi for the provider's authorization request of the email typed, with the flow's PKCE challenge,
// nonce and DPoP thumbprint, and keeps Kagi's flow token and the hash of its state for the callback (ADR 34, point 1,
// steps 2 and 3). The browser gets only the address to go to.
func (uc *StartSSOSignIn) Execute(ctx context.Context, in StartSSOSignInInput) (string, error) {
	if in.Flow.Email == "" || (in.Flow.Stage != domain.StagePassword && in.Flow.Stage != domain.StageSSO) {
		return "", errs.New(domain.ErrSignInExpired, "type the email first")
	}
	redirect, err := uc.deps.Identity.StartSSOSignIn(ctx, domain.SSOStart{Client: in.Client, Email: in.Flow.Email,
		CodeChallenge: domain.BuildCodeChallenge(in.Flow.CodeVerifier), Nonce: in.Flow.Nonce, DPoPJkt: in.Flow.ProofKeyThumbprint,
		StepUp: in.Flow.StepUp})
	if err != nil {
		return "", err
	}
	flow := in.Flow
	flow.Stage, flow.FlowToken, flow.SSOStateHash = domain.StageSSO, redirect.FlowToken, domain.HashSecret(redirect.State)
	if err = uc.deps.Flows.UpdateSignInFlow(ctx, flow); err != nil {
		return "", err
	}
	return redirect.AuthorizeURL, nil
}

type FinishSSOSignInInput struct {
	// FlowID is the value of the SSO cookie, the only cookie a navigation from the provider brings back.
	FlowID string
	Client domain.SignInClient
	State  string
	Code   string
	Error  string
}

type FinishSSOSignIn struct {
	deps LoginDeps
}

func NewFinishSSOSignIn(deps LoginDeps) *FinishSSOSignIn {
	return &FinishSSOSignIn{deps: deps}
}

// Execute is the provider's return: without the cookie of a live flow at sso, or with another state, Kagi is never
// called, which stops a sign-in CSRF. Kagi then finishes with the code, or audits the provider's error, and the
// sign-in goes on as after the password: the second factor, or the session. The provider's code is good once, so a
// refusal ends the flow.
func (uc *FinishSSOSignIn) Execute(ctx context.Context, in FinishSSOSignInInput) (SignInResult, error) {
	flow, err := readLiveFlow(ctx, uc.deps, in.FlowID)
	if err != nil {
		return SignInResult{}, err
	}
	if flow.Stage != domain.StageSSO {
		return SignInResult{}, errs.New(domain.ErrSignInExpired, "the sign-in is not on its way to the provider")
	}
	if !flow.HasSSOState(in.State) {
		return SignInResult{}, errs.New(domain.ErrLoginFailed, "the provider sent back another state")
	}
	step, err := uc.deps.Identity.FinishSSOSignIn(ctx, domain.SSOFinish{Client: in.Client, FlowToken: flow.FlowToken, State: in.State,
		Code: in.Code, Error: in.Error})
	if err != nil {
		if deleteErr := uc.deps.Flows.DeleteSignInFlow(ctx, flow.IDHash); deleteErr != nil {
			uc.deps.Logger.WarnContext(ctx, "delete a refused sign-in", "error", deleteErr)
		}
		return SignInResult{}, err
	}
	flow.SSOStateHash = nil
	return advance(ctx, uc.deps, flow, step)
}

// SignInProgress is where a sign-in stands, for the SPA to go on after the provider sent the browser back.
type SignInProgress struct {
	Stage     domain.SignInStage
	Email     string
	CSRFToken string
	ReturnTo  string
	StepUp    bool
}

type ResumeSignIn struct {
	deps LoginDeps
}

func NewResumeSignIn(deps LoginDeps) *ResumeSignIn {
	return &ResumeSignIn{deps: deps}
}

// Execute answers the stage of the flow of the login cookie and the CSRF token of its next steps.
func (uc *ResumeSignIn) Execute(ctx context.Context, flowID string) (SignInProgress, error) {
	flow, err := readLiveFlow(ctx, uc.deps, flowID)
	if err != nil {
		return SignInProgress{}, err
	}
	return SignInProgress{Stage: flow.Stage, Email: flow.Email, CSRFToken: flow.CSRFToken, ReturnTo: flow.ReturnTo,
		StepUp: flow.StepUp}, nil
}

func readLiveFlow(ctx context.Context, deps LoginDeps, flowID string) (domain.SignInFlow, error) {
	if flowID == "" {
		return domain.SignInFlow{}, errs.New(domain.ErrSignInExpired, "")
	}
	flow, ok, err := deps.Flows.GetSignInFlow(ctx, domain.HashSecret(flowID))
	if err != nil {
		return domain.SignInFlow{}, err
	}
	if !ok || flow.IsExpired(deps.Clock.Now()) {
		return domain.SignInFlow{}, errs.New(domain.ErrSignInExpired, "")
	}
	flow.ID = flowID
	return flow, nil
}
