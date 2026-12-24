package httpapi

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

// SignInPrefix is where the steps of a sign-in live; the SignInGuard stands in front of them instead of the session's.
const SignInPrefix = "/bff/sign-in"

// SignInHandlers are the steps of the sign-in on the console's screen: email, password or the tenant's identity
// provider, the change of a temporary password, the enrollment of a TOTP and the second factor (ADR 30, ADR 34). The
// password and the codes go straight to Kagi.
type SignInHandlers struct {
	Start          *command.StartSignIn
	Discover       *command.DiscoverSignIn
	Password       *command.SubmitPassword
	PasswordChange *command.ChangePassword
	MFASetup       *command.SetUpMFA
	MFAConfirm     *command.ConfirmMFA
	MFAVerify      *command.VerifyMFA
	PasswordReset  *command.RequestPasswordReset
	ResetConfirm   *command.ConfirmPasswordReset
	Invitation     *command.AcceptInvitation
	Recovery       *command.AcceptRecovery
	SSOStart       *command.StartSSOSignIn
	SSOFinish      *command.FinishSSOSignIn
	Resume         *command.ResumeSignIn
}

type StartSignInInput struct {
	ReturnTo string `query:"return_to" maxLength:"2048" doc:"Path of the console to open after the sign-in"`
	StepUp   bool   `query:"step_up" doc:"The sign-in answers MADO-0001: it asks the second factor, or enrolls it, also when the organization turned it off (ADR 40)"`
}

type StartSignInOutput struct {
	SetCookie    []http.Cookie `header:"Set-Cookie"`
	CacheControl string        `header:"Cache-Control"`
	Body         struct {
		CSRFToken string `json:"csrf_token" doc:"Send it in X-Mado-CSRF with every step of this sign-in"`
	}
}

type ResumeSignInInput struct {
	FlowID string `cookie:"__Host-mado-login" doc:"The login cookie of the sign-in"`
}

type ResumeSignInOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         struct {
		Stage     string `json:"stage" enum:"email,password,password_change,mfa_setup,mfa,sso" doc:"Step the sign-in is at"`
		Email     string `json:"email,omitempty" doc:"Email the person typed"`
		CSRFToken string `json:"csrf_token" doc:"Send it in X-Mado-CSRF with every step of this sign-in"`
		ReturnTo  string `json:"return_to" doc:"Where to go once done"`
		StepUp    bool   `json:"step_up" doc:"The sign-in answers MADO-0001 and asks the second factor whatever the organization's policy (ADR 40)"`
	}
}

type SSOStartOutput struct {
	SetCookie    []http.Cookie `header:"Set-Cookie"`
	CacheControl string        `header:"Cache-Control"`
	Body         struct {
		AuthorizeURL string `json:"authorize_url" doc:"The provider's authorization request: send the browser there"`
	}
}

type DiscoverInput struct {
	Body struct {
		Email string `json:"email" format:"email" maxLength:"254" doc:"Email the person signs in with"`
	}
}

type SSOBody struct {
	ID          string `json:"id" doc:"Provider of the organization"`
	DisplayName string `json:"display_name" doc:"Name shown on its button"`
}

type DiscoverOutput struct {
	Body struct {
		Password      bool     `json:"password" doc:"The email signs in with a password; also true for an email Kagi does not know"`
		SSO           *SSOBody `json:"sso" doc:"Single sign-on of the organization, when it has one"`
		Passkey       bool     `json:"passkey" doc:"The email may sign in with a passkey"`
		PasswordReset bool     `json:"password_reset" doc:"The installation sends reset links: show \"Forgot password\"; the same for every email"`
	}
}

type PasswordResetInput struct {
	Body struct {
		Email string `json:"email" format:"email" maxLength:"254" doc:"Email of the account to reset"`
	}
}

type PasswordResetConfirmInput struct {
	Body struct {
		ResetToken  string `json:"reset_token" minLength:"1" maxLength:"100" doc:"Token of the reset link, from the fragment of its address"`
		NewPassword string `json:"new_password" minLength:"1" maxLength:"1024" doc:"New password, checked against the organization's policy"`
	}
}

type InvitationAcceptInput struct {
	Body struct {
		InvitationToken string `json:"invitation_token" minLength:"1" maxLength:"100" doc:"Token of the invitation's link, from the fragment of its address"`
		NewPassword     string `json:"new_password" minLength:"1" maxLength:"1024" doc:"Password of the new person, checked against the organization's policy"`
	}
}

type RecoveryAcceptInput struct {
	Body struct {
		RecoveryToken string `json:"recovery_token" minLength:"1" maxLength:"100" doc:"Token of the recovery's link, from the fragment of its address"`
		NewPassword   string `json:"new_password" minLength:"1" maxLength:"1024" doc:"Password of the new administrator, checked against the organization's policy"`
	}
}

type PasswordInput struct {
	Body struct {
		Password string `json:"password" minLength:"1" maxLength:"1024" doc:"Password; sent to Kagi and kept nowhere"`
	}
}

type PasswordChangeInput struct {
	Body struct {
		NewPassword string `json:"new_password" minLength:"1" maxLength:"1024" doc:"New password, checked against the organization's policy"`
	}
}

type PasscodeInput struct {
	Body struct {
		Passcode string `json:"passcode" minLength:"1" maxLength:"16" doc:"Code of the authenticator app"`
	}
}

type VerifyInput struct {
	Body struct {
		Passcode     string `json:"passcode,omitempty" maxLength:"16" doc:"Code of the authenticator app"`
		RecoveryCode string `json:"recovery_code,omitempty" maxLength:"64" doc:"A recovery code, instead of the code"`
	}
}

type MFASetupOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         struct {
		Secret     string `json:"secret" doc:"TOTP secret, to type when the QR code cannot be read"`
		OTPAuthURL string `json:"otpauth_url" doc:"otpauth:// URL the browser draws as a QR code"`
	}
}

type SignInStepBody struct {
	Next          string   `json:"next" enum:"password_change,mfa_setup,mfa,done" doc:"Step to show next; done once the session exists"`
	Methods       []string `json:"methods,omitempty" doc:"Second factors the person may enroll or use"`
	RecoveryCodes []string `json:"recovery_codes,omitempty" doc:"Recovery codes of the TOTP just enrolled, shown only once"`
	ReturnTo      string   `json:"return_to,omitempty" doc:"Where to go once done"`
}

type SignInStepOutput struct {
	SetCookie    []http.Cookie `header:"Set-Cookie"`
	CacheControl string        `header:"Cache-Control"`
	Body         SignInStepBody
}

var signInStepErrors = []errs.Definition{domain.ErrCSRFRejected, domain.ErrSignInExpired, domain.ErrSignInLocked,
	domain.ErrProductUnavailable, domain.ErrAddressNotAllowed}

func declareStep(defs ...errs.Definition) []errs.Definition {
	return append(append([]errs.Definition{}, signInStepErrors...), defs...)
}

func (h SignInHandlers) Register(api huma.API) {
	tags := []string{"Sign-in"}
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "startSignIn", Method: http.MethodGet, Path: SignInPrefix, Tags: tags, Summary: "Start a sign-in",
		Description: "Opens a sign-in in this browser: the login cookie (SameSite=Strict, 10 min) and the CSRF token of its steps.",
		Security:    []map[string][]string{},
	}, domain.ErrInvalidReturnTo), h.start)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "resumeSignIn", Method: http.MethodGet, Path: SignInPrefix + "/flow", Tags: tags, Summary: "Where the sign-in stands",
		Description: "After the identity provider sent the browser back, the step of the sign-in of the login cookie and the CSRF token of its steps.",
	}, domain.ErrSignInExpired, domain.ErrSignInLocked), h.resume)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "startSsoSignIn", Method: http.MethodPost, Path: SignInPrefix + "/sso/start", Tags: tags,
		Summary: "Sign in through the organization's identity provider",
		Description: "Answers the provider's address for the browser to go to, and sets the SSO cookie (SameSite=Lax, 10 min) the " +
			"provider's return brings back to /bff/sso/callback. The SPA navigates there itself: a fetch cannot follow a redirect to another site.",
	}, declareStep(domain.ErrSSOUnavailable)...), h.startSSO)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "discoverSignIn", Method: http.MethodPost, Path: SignInPrefix + "/discover", Tags: tags,
		Summary: "How an email signs in", Description: "Never says whether the email exists nor which organization it is of.",
	}, declareStep(domain.ErrLoginFailed)...), h.discover)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "signInWithPassword", Method: http.MethodPost, Path: SignInPrefix + "/password", Tags: tags,
		Summary: "Sign in with the password", Description: "A wrong password and an unknown email answer the same.",
	}, declareStep(domain.ErrLoginFailed, domain.ErrPasswordExpired, domain.ErrTenantUnavailable)...), h.submitPassword)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "changeSignInPassword", Method: http.MethodPost, Path: SignInPrefix + "/password-change", Tags: tags,
		Summary: "Change the temporary password", Description: "Comes before the enrollment of the second factor.",
	}, declareStep(domain.ErrPasswordRejected)...), h.changePassword)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "startSignInMfaSetup", Method: http.MethodPost, Path: SignInPrefix + "/mfa/setup", Tags: tags,
		Summary: "Start the TOTP enrollment", Description: "The secret stays in Kagi; the browser draws the QR code.",
	}, declareStep()...), h.setUpMFA)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "confirmSignInMfaSetup", Method: http.MethodPost, Path: SignInPrefix + "/mfa/confirm", Tags: tags,
		Summary: "Confirm the TOTP", Description: "Finishes the sign-in and answers the recovery codes, once.",
	}, declareStep(domain.ErrMFAFailed, domain.ErrMFACodeUsed, domain.ErrLoginFailed)...), h.confirmMFA)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "verifySignInMfa", Method: http.MethodPost, Path: SignInPrefix + "/mfa/verify", Tags: tags,
		Summary: "Pass the second factor", Description: "The code of the authenticator or a recovery code; finishes the sign-in.",
	}, declareStep(domain.ErrMFAFailed, domain.ErrMFACodeUsed, domain.ErrLoginFailed)...), h.verifyMFA)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "requestPasswordReset", Method: http.MethodPost, Path: SignInPrefix + "/password-reset", Tags: tags,
		Summary: "Ask for a reset link", DefaultStatus: http.StatusAccepted,
		Description: "Always 202: Kagi emails the link to the account when there is one, and never says whether there is.",
	}, declareStep(domain.ErrLoginFailed)...), h.requestReset)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "confirmPasswordReset", Method: http.MethodPost, Path: SignInPrefix + "/password-reset/confirm", Tags: tags,
		Summary: "Set a new password with a reset link", DefaultStatus: http.StatusNoContent,
		Description: "The link works once; the person's sessions end and the sign-in starts again with the new password.",
	}, declareStep(domain.ErrResetLinkExpired, domain.ErrPasswordRejected)...), h.confirmReset)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "acceptInvitation", Method: http.MethodPost, Path: SignInPrefix + "/invitation/accept", Tags: tags,
		Summary: "Accept the invitation of an organization's first administrator", DefaultStatus: http.StatusNoContent,
		Description: "Kagi creates the person with the password they chose and uses the link up; then they sign in with it.",
	}, declareStep(domain.ErrInvitationExpired, domain.ErrInvitationTaken, domain.ErrPasswordRejected)...), h.acceptInvitation)
	huma.Register(api, httpkit.NewSignInOperation(huma.Operation{
		OperationID: "acceptRecovery", Method: http.MethodPost, Path: SignInPrefix + "/recovery/accept", Tags: tags,
		Summary: "Accept the recovery of an organization that lost its administrators", DefaultStatus: http.StatusNoContent,
		Description: "Kagi makes the recovery contact the administrator, with the password they chose, and turns off the access of the former ones.",
	}, declareStep(domain.ErrRecoveryExpired, domain.ErrRecoveryWaiting, domain.ErrInvitationTaken, domain.ErrPasswordRejected)...), h.acceptRecovery)
}

func (h SignInHandlers) start(ctx context.Context, in *StartSignInInput) (*StartSignInOutput, error) {
	out, err := h.Start.Execute(ctx, command.StartSignInInput{ReturnTo: in.ReturnTo, StepUp: in.StepUp})
	if err != nil {
		return nil, err
	}
	answer := &StartSignInOutput{CacheControl: "no-store",
		SetCookie: []http.Cookie{buildCookie(httpkit.SignInCookie, out.FlowID, int(domain.LoginLifetime.Seconds()))}}
	answer.Body.CSRFToken = out.CSRFToken
	return answer, nil
}

func readFlow(ctx context.Context) (domain.SignInFlow, error) {
	flow, ok := ReadSignInFlow(ctx)
	if !ok {
		return domain.SignInFlow{}, errs.New(domain.ErrSignInExpired, "")
	}
	return flow, nil
}

func (h SignInHandlers) discover(ctx context.Context, in *DiscoverInput) (*DiscoverOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	methods, err := h.Discover.Execute(ctx, command.DiscoverSignInInput{Flow: flow, Client: ReadSignInClient(ctx), Email: in.Body.Email})
	if err != nil {
		return nil, err
	}
	out := &DiscoverOutput{}
	out.Body.Password, out.Body.Passkey, out.Body.PasswordReset = methods.Password, methods.Passkey, methods.PasswordReset
	if methods.SSO != nil {
		out.Body.SSO = &SSOBody{ID: methods.SSO.ID, DisplayName: methods.SSO.DisplayName}
	}
	return out, nil
}

func (h SignInHandlers) resume(ctx context.Context, in *ResumeSignInInput) (*ResumeSignInOutput, error) {
	progress, err := h.Resume.Execute(ctx, in.FlowID)
	if err != nil {
		return nil, err
	}
	out := &ResumeSignInOutput{CacheControl: "no-store"}
	out.Body.Stage, out.Body.Email, out.Body.CSRFToken, out.Body.ReturnTo = string(progress.Stage), progress.Email, progress.CSRFToken,
		progress.ReturnTo
	out.Body.StepUp = progress.StepUp
	return out, nil
}

func (h SignInHandlers) startSSO(ctx context.Context, _ *struct{}) (*SSOStartOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	authorizeURL, err := h.SSOStart.Execute(ctx, command.StartSSOSignInInput{Flow: flow, Client: ReadSignInClient(ctx)})
	if err != nil {
		return nil, err
	}
	out := &SSOStartOutput{CacheControl: "no-store",
		SetCookie: []http.Cookie{buildSSOCookie(flow.ID, int(domain.LoginLifetime.Seconds()))}}
	out.Body.AuthorizeURL = authorizeURL
	return out, nil
}

func (h SignInHandlers) submitPassword(ctx context.Context, in *PasswordInput) (*SignInStepOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	return answerStep(h.Password.Execute(ctx, command.SubmitPasswordInput{Flow: flow, Client: ReadSignInClient(ctx),
		Password: in.Body.Password}))
}

func (h SignInHandlers) changePassword(ctx context.Context, in *PasswordChangeInput) (*SignInStepOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	return answerStep(h.PasswordChange.Execute(ctx, command.FlowStepInput{Flow: flow, Client: ReadSignInClient(ctx),
		NewPassword: in.Body.NewPassword}))
}

func (h SignInHandlers) setUpMFA(ctx context.Context, _ *struct{}) (*MFASetupOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	setup, err := h.MFASetup.Execute(ctx, command.FlowStepInput{Flow: flow, Client: ReadSignInClient(ctx)})
	if err != nil {
		return nil, err
	}
	out := &MFASetupOutput{CacheControl: "no-store"}
	out.Body.Secret, out.Body.OTPAuthURL = setup.Secret, setup.OTPAuthURL
	return out, nil
}

func (h SignInHandlers) confirmMFA(ctx context.Context, in *PasscodeInput) (*SignInStepOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	return answerStep(h.MFAConfirm.Execute(ctx, command.FlowStepInput{Flow: flow, Client: ReadSignInClient(ctx),
		Passcode: in.Body.Passcode}))
}

func (h SignInHandlers) verifyMFA(ctx context.Context, in *VerifyInput) (*SignInStepOutput, error) {
	flow, err := readFlow(ctx)
	if err != nil {
		return nil, err
	}
	return answerStep(h.MFAVerify.Execute(ctx, command.FlowStepInput{Flow: flow, Client: ReadSignInClient(ctx),
		Passcode: in.Body.Passcode, RecoveryCode: in.Body.RecoveryCode}))
}

func (h SignInHandlers) requestReset(ctx context.Context, in *PasswordResetInput) (*struct{}, error) {
	return nil, h.PasswordReset.Execute(ctx, command.RequestPasswordResetInput{Client: ReadSignInClient(ctx), Email: in.Body.Email})
}

func (h SignInHandlers) confirmReset(ctx context.Context, in *PasswordResetConfirmInput) (*struct{}, error) {
	return nil, h.ResetConfirm.Execute(ctx, command.ConfirmPasswordResetInput{Client: ReadSignInClient(ctx),
		Token: in.Body.ResetToken, NewPassword: in.Body.NewPassword})
}

func (h SignInHandlers) acceptInvitation(ctx context.Context, in *InvitationAcceptInput) (*struct{}, error) {
	return nil, h.Invitation.Execute(ctx, command.AcceptInvitationInput{Client: ReadSignInClient(ctx),
		Token: in.Body.InvitationToken, NewPassword: in.Body.NewPassword})
}

func (h SignInHandlers) acceptRecovery(ctx context.Context, in *RecoveryAcceptInput) (*struct{}, error) {
	return nil, h.Recovery.Execute(ctx, command.AcceptRecoveryInput{Client: ReadSignInClient(ctx),
		Token: in.Body.RecoveryToken, NewPassword: in.Body.NewPassword})
}

// answerStep opens the session in the browser once the sign-in is done, and drops the login cookie with it.
func answerStep(result command.SignInResult, err error) (*SignInStepOutput, error) {
	if err != nil {
		return nil, err
	}
	out := &SignInStepOutput{CacheControl: "no-store", Body: SignInStepBody{Next: string(result.Next), Methods: result.Methods}}
	if result.Session != nil {
		s := result.Session
		out.SetCookie = []http.Cookie{buildCookie(httpkit.SignInCookie, "", -1),
			buildCookie(httpkit.SessionCookie, s.ID, int(s.ExpiresAt.Sub(s.CreatedAt).Seconds()))}
		out.Body.RecoveryCodes, out.Body.ReturnTo = result.RecoveryCodes, result.ReturnTo
	}
	return out, nil
}
