package command

import (
	"context"
	"strings"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type AcceptRecoveryInput struct {
	Client      domain.SignInClient
	Token       string
	NewPassword string
}

type AcceptRecovery struct {
	deps LoginDeps
}

func NewAcceptRecovery(deps LoginDeps) *AcceptRecovery {
	return &AcceptRecovery{deps: deps}
}

// Execute makes the recovery contact the administrator of the tenant with the token of the link and the password they
// chose (ADR 42). They then sign in with it and set up a new second factor.
func (uc *AcceptRecovery) Execute(ctx context.Context, in AcceptRecoveryInput) error {
	token := strings.TrimSpace(in.Token)
	if token == "" {
		return errs.New(domain.ErrRecoveryExpired, "the recovery has no token")
	}
	if in.NewPassword == "" {
		return errs.New(domain.ErrPasswordRejected, "the new password is required")
	}
	return uc.deps.Identity.AcceptRecovery(ctx, domain.RecoveryAccept{Client: in.Client, Token: token, NewPassword: in.NewPassword})
}
