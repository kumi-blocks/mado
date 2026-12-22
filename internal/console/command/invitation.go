package command

import (
	"context"
	"strings"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type AcceptInvitationInput struct {
	Client      domain.SignInClient
	Token       string
	NewPassword string
}

type AcceptInvitation struct {
	deps LoginDeps
}

func NewAcceptInvitation(deps LoginDeps) *AcceptInvitation {
	return &AcceptInvitation{deps: deps}
}

// Execute creates the first admin of a customer with the token of the invitation's link and the password they chose
// (ADR 42). Kagi uses the link up; the person then signs in with the password.
func (uc *AcceptInvitation) Execute(ctx context.Context, in AcceptInvitationInput) error {
	token := strings.TrimSpace(in.Token)
	if token == "" {
		return errs.New(domain.ErrInvitationExpired, "the invitation has no token")
	}
	if in.NewPassword == "" {
		return errs.New(domain.ErrPasswordRejected, "the new password is required")
	}
	return uc.deps.Identity.AcceptInvitation(ctx, domain.InvitationAccept{Client: in.Client, Token: token, NewPassword: in.NewPassword})
}
