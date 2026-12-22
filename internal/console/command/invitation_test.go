package command

import (
	"context"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

func TestTheInvitationGoesToKagiWithTheTokenOfTheLink(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	client := domain.SignInClient{IP: "203.0.113.9", UserAgent: "browser"}
	in := AcceptInvitationInput{Client: client, Token: " tok ", NewPassword: " new pw "}
	if err := NewAcceptInvitation(s.deps).Execute(context.Background(), in); err != nil {
		t.Fatal(err)
	}
	want := domain.InvitationAccept{Client: client, Token: "tok", NewPassword: " new pw "}
	if len(s.kagi.accepts) != 1 || s.kagi.accepts[0] != want {
		t.Fatalf("accepts = %+v", s.kagi.accepts)
	}

	s.kagi.refuse["invitation/accept"] = errs.New(domain.ErrInvitationExpired, "")
	if err := NewAcceptInvitation(s.deps).Execute(context.Background(), in); !errs.HasCode(err, domain.ErrInvitationExpired) {
		t.Fatalf("err = %v", err)
	}
}

func TestAnInvitationWithoutTokenOrPasswordNeverReachesKagi(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	ctx := context.Background()
	if err := NewAcceptInvitation(s.deps).Execute(ctx, AcceptInvitationInput{NewPassword: "pw"}); !errs.HasCode(err, domain.ErrInvitationExpired) {
		t.Errorf("no token: %v", err)
	}
	if err := NewAcceptInvitation(s.deps).Execute(ctx, AcceptInvitationInput{Token: "tok"}); !errs.HasCode(err, domain.ErrPasswordRejected) {
		t.Errorf("no password: %v", err)
	}
	if len(s.kagi.accepts) != 0 {
		t.Fatalf("accepts = %+v", s.kagi.accepts)
	}
}
