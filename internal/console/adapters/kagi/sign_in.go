package kagi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// Kagi's sign-in API (ADR 30, points 1, 3 and 4). Its paths, fields, assertion claims and error codes are all in this
// file, so they follow Kagi's contract in one place.
const (
	signInClientID        = "console"
	signInAssertionHeader = "Kumi-Client-Assertion"
	claimClientIP         = "client_ip"
	claimUserAgent        = "user_agent"
	mfaTypeApp            = "app"

	pathDiscover       = "/v1/sign-in/discover"
	pathPassword       = "/v1/sign-in/password"
	pathPasswordChange = "/v1/sign-in/password-change"
	pathMFASetup       = "/v1/sign-in/mfa/setup"
	pathMFAConfirm     = "/v1/sign-in/mfa/confirm"
	pathMFAVerify      = "/v1/sign-in/mfa/verify"
	pathPasswordReset  = "/v1/sign-in/password-reset"
	pathResetConfirm   = "/v1/sign-in/password-reset/confirm"
	pathInvitation     = "/v1/sign-in/invitation/accept"
	pathRecovery       = "/v1/sign-in/recovery/accept"
	pathSSOStart       = "/v1/sign-in/sso/start"
	pathSSOFinish      = "/v1/sign-in/sso/finish"
)

// signInErrors is how Kagi's codes read in the console. A refused assertion (KUMI-0002) and the ceiling of calls of
// the console (KUMI-0012) are the installation's fault, never the person's. A refusal without a known code is a failed
// sign-in.
var signInErrors = map[string]errs.Definition{
	"KUMI-0002": domain.ErrProductUnavailable,
	"KUMI-0006": domain.ErrInvitationTaken,
	"KUMI-0012": domain.ErrProductUnavailable,
	"KAGI-0004": domain.ErrPasswordRejected,
	"KAGI-0014": domain.ErrLoginFailed,
	"KAGI-0015": domain.ErrPasswordExpired,
	"KAGI-0016": domain.ErrSignInLocked,
	"KAGI-0017": domain.ErrMFAFailed,
	"KAGI-0018": domain.ErrSignInExpired,
	"KAGI-0019": domain.ErrTenantUnavailable,
	"KAGI-0020": domain.ErrInvitationTaken,
	"KAGI-0024": domain.ErrAddressNotAllowed,
	"KAGI-0031": domain.ErrResetLinkExpired,
	"KAGI-0043": domain.ErrSSOUnavailable,
	"KAGI-0044": domain.ErrLoginFailed,
	"KAGI-0049": domain.ErrInvitationExpired,
	"KAGI-0055": domain.ErrRecoveryWaiting,
	"KAGI-0056": domain.ErrRecoveryExpired,
	"KAGI-0057": domain.ErrMFACodeUsed,
}

type discoverRequest struct {
	Email string `json:"email"`
}

type discoverResponse struct {
	Password bool `json:"password"`
	SSO      *struct {
		ID          string `json:"id"`
		DisplayName string `json:"display_name"`
	} `json:"sso"`
	Passkey       bool `json:"passkey"`
	PasswordReset bool `json:"password_reset"`
}

type passwordResetRequest struct {
	Email string `json:"email"`
}

type resetConfirmRequest struct {
	ResetToken  string `json:"reset_token"`
	NewPassword string `json:"new_password"`
}

type invitationAcceptRequest struct {
	InvitationToken string `json:"invitation_token"`
	NewPassword     string `json:"new_password"`
}

type recoveryAcceptRequest struct {
	RecoveryToken string `json:"recovery_token"`
	NewPassword   string `json:"new_password"`
}

// passwordRequest carries an S256 challenge, Kagi's sign-in takes no other method, and the thumbprint of the console's
// DPoP key, the only key that redeems the code. StepUp asks the second factor whatever the tenant's policy (ADR 40).
type passwordRequest struct {
	Email         string `json:"email"`
	Password      string `json:"password"`
	CodeChallenge string `json:"code_challenge"`
	Nonce         string `json:"nonce"`
	DPoPJkt       string `json:"dpop_jkt"`
	StepUp        bool   `json:"step_up,omitempty"`
}

type ssoStartRequest struct {
	Email         string `json:"email"`
	CodeChallenge string `json:"code_challenge"`
	Nonce         string `json:"nonce"`
	DPoPJkt       string `json:"dpop_jkt"`
	StepUp        bool   `json:"step_up,omitempty"`
}

type ssoStartResponse struct {
	AuthorizeURL string `json:"authorize_url"`
	FlowToken    string `json:"flow_token"`
	State        string `json:"state"`
}

type ssoFinishRequest struct {
	FlowToken string `json:"flow_token"`
	State     string `json:"state"`
	Code      string `json:"code,omitempty"`
	Error     string `json:"error,omitempty"`
}

type passwordChangeRequest struct {
	FlowToken   string `json:"flow_token"`
	NewPassword string `json:"new_password"`
}

type mfaSetupRequest struct {
	FlowToken string `json:"flow_token"`
	Type      string `json:"type"`
}

type mfaSetupResponse struct {
	Secret     string `json:"secret"`
	OTPAuthURL string `json:"otpauth_url"`
}

type passcodeRequest struct {
	FlowToken    string `json:"flow_token"`
	Passcode     string `json:"passcode,omitempty"`
	RecoveryCode string `json:"recovery_code,omitempty"`
}

type stepResponse struct {
	Next          string   `json:"next"`
	FlowToken     string   `json:"flow_token"`
	Methods       []string `json:"methods"`
	Code          string   `json:"code"`
	ClientID      string   `json:"client_id"`
	RecoveryCodes []string `json:"recovery_codes"`
}

func (c *Client) DiscoverSignIn(ctx context.Context, client domain.SignInClient, email string) (domain.SignInMethods, error) {
	var out discoverResponse
	if err := c.sendSignIn(ctx, client, pathDiscover, discoverRequest{Email: email}, &out); err != nil {
		return domain.SignInMethods{}, err
	}
	methods := domain.SignInMethods{Password: out.Password, Passkey: out.Passkey, PasswordReset: out.PasswordReset}
	if out.SSO != nil {
		methods.SSO = &domain.SSOProvider{ID: out.SSO.ID, DisplayName: out.SSO.DisplayName}
	}
	return methods, nil
}

func (c *Client) SignInWithPassword(ctx context.Context, r domain.PasswordSignIn) (domain.SignInStep, error) {
	body := passwordRequest{Email: r.Email, Password: r.Password, CodeChallenge: r.CodeChallenge, Nonce: r.Nonce, DPoPJkt: r.DPoPJkt,
		StepUp: r.StepUp}
	return c.sendStep(ctx, r.Client, pathPassword, body)
}

func (c *Client) ChangeSignInPassword(ctx context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	return c.sendStep(ctx, r.Client, pathPasswordChange, passwordChangeRequest{FlowToken: r.FlowToken, NewPassword: r.NewPassword})
}

func (c *Client) StartMFASetup(ctx context.Context, r domain.FlowStep) (domain.MFASetup, error) {
	var out mfaSetupResponse
	if err := c.sendSignIn(ctx, r.Client, pathMFASetup, mfaSetupRequest{FlowToken: r.FlowToken, Type: mfaTypeApp}, &out); err != nil {
		return domain.MFASetup{}, err
	}
	if out.Secret == "" || out.OTPAuthURL == "" {
		return domain.MFASetup{}, errs.New(domain.ErrProductUnavailable, "Kagi answered the TOTP setup without its secret")
	}
	return domain.MFASetup{Secret: out.Secret, OTPAuthURL: out.OTPAuthURL}, nil
}

func (c *Client) ConfirmMFASetup(ctx context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	return c.sendStep(ctx, r.Client, pathMFAConfirm, passcodeRequest{FlowToken: r.FlowToken, Passcode: r.Passcode})
}

func (c *Client) VerifySignInMFA(ctx context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	return c.sendStep(ctx, r.Client, pathMFAVerify, passcodeRequest{FlowToken: r.FlowToken, Passcode: r.Passcode,
		RecoveryCode: r.RecoveryCode})
}

func (c *Client) StartSSOSignIn(ctx context.Context, r domain.SSOStart) (domain.SSORedirect, error) {
	var out ssoStartResponse
	body := ssoStartRequest{Email: r.Email, CodeChallenge: r.CodeChallenge, Nonce: r.Nonce, DPoPJkt: r.DPoPJkt, StepUp: r.StepUp}
	if err := c.sendSignIn(ctx, r.Client, pathSSOStart, body, &out); err != nil {
		return domain.SSORedirect{}, err
	}
	if out.FlowToken == "" || out.State == "" || !isNavigable(out.AuthorizeURL) {
		return domain.SSORedirect{}, errs.New(domain.ErrProductUnavailable, "Kagi answered the SSO start without a provider's address")
	}
	return domain.SSORedirect{AuthorizeURL: out.AuthorizeURL, FlowToken: out.FlowToken, State: out.State}, nil
}

// isNavigable keeps the browser to an http(s) address, since the SPA navigates to it.
func isNavigable(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != ""
}

func (c *Client) FinishSSOSignIn(ctx context.Context, r domain.SSOFinish) (domain.SignInStep, error) {
	return c.sendStep(ctx, r.Client, pathSSOFinish, ssoFinishRequest{FlowToken: r.FlowToken, State: r.State, Code: r.Code, Error: r.Error})
}

func (c *Client) RequestPasswordReset(ctx context.Context, client domain.SignInClient, email string) error {
	return c.sendSignIn(ctx, client, pathPasswordReset, passwordResetRequest{Email: email}, nil)
}

func (c *Client) ConfirmPasswordReset(ctx context.Context, r domain.PasswordReset) error {
	return c.sendSignIn(ctx, r.Client, pathResetConfirm, resetConfirmRequest{ResetToken: r.Token, NewPassword: r.NewPassword}, nil)
}

func (c *Client) AcceptInvitation(ctx context.Context, r domain.InvitationAccept) error {
	return c.sendSignIn(ctx, r.Client, pathInvitation, invitationAcceptRequest{InvitationToken: r.Token, NewPassword: r.NewPassword}, nil)
}

func (c *Client) AcceptRecovery(ctx context.Context, r domain.RecoveryAccept) error {
	return c.sendSignIn(ctx, r.Client, pathRecovery, recoveryAcceptRequest{RecoveryToken: r.Token, NewPassword: r.NewPassword}, nil)
}

func (c *Client) sendStep(ctx context.Context, client domain.SignInClient, path string, body any) (domain.SignInStep, error) {
	var out stepResponse
	if err := c.sendSignIn(ctx, client, path, body, &out); err != nil {
		return domain.SignInStep{}, err
	}
	step := domain.SignInStep{Next: domain.SignInStage(out.Next), FlowToken: out.FlowToken, Methods: out.Methods, Code: out.Code,
		RecoveryCodes: out.RecoveryCodes}
	if out.Code == "" {
		return step, nil
	}
	tenantID, err := parseClientID(out.ClientID)
	if err != nil {
		return domain.SignInStep{}, err
	}
	step.TenantID = tenantID
	return step, nil
}

// parseClientID reads the tenant of the console app Kagi issued the code for, <tid>.console.
func parseClientID(clientID string) (ids.UUID, error) {
	tenant, ok := strings.CutSuffix(clientID, "."+consoleAppID)
	tenantID, err := ids.Parse(tenant)
	if !ok || err != nil || tenantID.IsNil() {
		return ids.Nil, errs.New(domain.ErrLoginFailed, fmt.Sprintf("Kagi issued the code for %q, not a console app", clientID))
	}
	return tenantID, nil
}

// sendSignIn calls the sign-in API as the platform's console client, with the browser's IP and user agent inside
// the signed assertion, so nothing on the network between the console and Kagi can change them. A nil out takes an
// answer without a body.
func (c *Client) sendSignIn(ctx context.Context, client domain.SignInClient, path string, body, out any) error {
	d, err := c.discover(ctx)
	if err != nil {
		return err
	}
	assertion, err := c.signAssertion(ctx, signInClientID, []string{d.Issuer},
		map[string]any{claimClientIP: client.IP, claimUserAgent: client.UserAgent})
	if err != nil {
		return err
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.issuer+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	setClientAddress(req)
	req.Header.Set("Accept", "application/json")
	req.Header.Set(signInAssertionHeader, assertion)
	resp, err := c.http.Do(req)
	if err != nil {
		return errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi's sign-in did not answer"), err)
	}
	defer func() { _ = resp.Body.Close() }()
	answer, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi's sign-in"), err)
	}
	if resp.StatusCode >= 300 {
		return readSignInRefusal(resp.StatusCode, path, answer)
	}
	if out == nil {
		return nil
	}
	if err = json.Unmarshal(answer, out); err != nil {
		return errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi's sign-in answered no JSON"), err)
	}
	return nil
}

type signInProblem struct {
	Code   string `json:"code"`
	Detail string `json:"detail"`
}

// readSignInRefusal never carries Kagi's detail to the browser: the console says only what the code means.
func readSignInRefusal(status int, path string, answer []byte) error {
	var p signInProblem
	_ = json.Unmarshal(answer, &p)
	if def, ok := signInErrors[p.Code]; ok {
		return errs.New(def, "")
	}
	switch {
	case status == http.StatusTooManyRequests:
		return errs.New(domain.ErrSignInLocked, "")
	case status == http.StatusNotFound || status >= http.StatusInternalServerError:
		return errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi answered %d to %s %s", status, path, p.Code))
	default:
		return errs.New(domain.ErrLoginFailed, "")
	}
}
