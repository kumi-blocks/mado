package command

import (
	"context"
	"net/mail"
	"strings"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type RequestPasswordResetInput struct {
	Client domain.SignInClient
	Email  string
}

type RequestPasswordReset struct {
	deps LoginDeps
}

func NewRequestPasswordReset(deps LoginDeps) *RequestPasswordReset {
	return &RequestPasswordReset{deps: deps}
}

// Execute asks Kagi to send the reset link of the email (ADR 30 phase B). Kagi answers the same whether the email
// exists or not, and so does the console.
func (uc *RequestPasswordReset) Execute(ctx context.Context, in RequestPasswordResetInput) error {
	email := strings.TrimSpace(in.Email)
	if _, err := mail.ParseAddress(email); err != nil {
		return errs.New(domain.ErrLoginFailed, "the email is not valid")
	}
	return uc.deps.Identity.RequestPasswordReset(ctx, in.Client, email)
}

type ConfirmPasswordResetInput struct {
	Client      domain.SignInClient
	Token       string
	NewPassword string
}

type ConfirmPasswordReset struct {
	deps LoginDeps
}

func NewConfirmPasswordReset(deps LoginDeps) *ConfirmPasswordReset {
	return &ConfirmPasswordReset{deps: deps}
}

// Execute sets the new password with the token of the link. Kagi uses the link up and ends the person's sessions;
// the person signs in again with the new password.
func (uc *ConfirmPasswordReset) Execute(ctx context.Context, in ConfirmPasswordResetInput) error {
	token := strings.TrimSpace(in.Token)
	if token == "" {
		return errs.New(domain.ErrResetLinkExpired, "the reset link has no token")
	}
	if in.NewPassword == "" {
		return errs.New(domain.ErrPasswordRejected, "the new password is required")
	}
	return uc.deps.Identity.ConfirmPasswordReset(ctx, domain.PasswordReset{Client: in.Client, Token: token, NewPassword: in.NewPassword})
}
