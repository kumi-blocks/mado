package command

import (
	"context"
	"slices"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

func TestTheResetLinkIsAskedForTheTrimmedEmailWithTheBrowser(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	client := domain.SignInClient{IP: "203.0.113.9", UserAgent: "browser"}
	if err := NewRequestPasswordReset(s.deps).Execute(context.Background(), RequestPasswordResetInput{Client: client, Email: " ana@acme.test "}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(s.kagi.resetEmails, []string{"ana@acme.test"}) {
		t.Fatalf("emails = %v", s.kagi.resetEmails)
	}
	err := NewRequestPasswordReset(s.deps).Execute(context.Background(), RequestPasswordResetInput{Email: "not an email"})
	if !errs.HasCode(err, domain.ErrLoginFailed) || len(s.kagi.resetEmails) != 1 {
		t.Fatalf("err = %v, emails = %v", err, s.kagi.resetEmails)
	}
}

func TestTheNewPasswordGoesToKagiWithTheTokenOfTheLink(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	client := domain.SignInClient{IP: "203.0.113.9", UserAgent: "browser"}
	in := ConfirmPasswordResetInput{Client: client, Token: " tok ", NewPassword: " new pw "}
	if err := NewConfirmPasswordReset(s.deps).Execute(context.Background(), in); err != nil {
		t.Fatal(err)
	}
	want := domain.PasswordReset{Client: client, Token: "tok", NewPassword: " new pw "}
	if len(s.kagi.resets) != 1 || s.kagi.resets[0] != want {
		t.Fatalf("resets = %+v", s.kagi.resets)
	}

	s.kagi.refuse["password-reset/confirm"] = errs.New(domain.ErrResetLinkExpired, "")
	if err := NewConfirmPasswordReset(s.deps).Execute(context.Background(), in); !errs.HasCode(err, domain.ErrResetLinkExpired) {
		t.Fatalf("err = %v", err)
	}
}

func TestAResetWithoutTokenOrPasswordNeverReachesKagi(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	ctx := context.Background()
	if err := NewConfirmPasswordReset(s.deps).Execute(ctx, ConfirmPasswordResetInput{NewPassword: "pw"}); !errs.HasCode(err, domain.ErrResetLinkExpired) {
		t.Errorf("no token: %v", err)
	}
	if err := NewConfirmPasswordReset(s.deps).Execute(ctx, ConfirmPasswordResetInput{Token: "tok"}); !errs.HasCode(err, domain.ErrPasswordRejected) {
		t.Errorf("no password: %v", err)
	}
	if len(s.kagi.resets) != 0 {
		t.Fatalf("resets = %+v", s.kagi.resets)
	}
}
