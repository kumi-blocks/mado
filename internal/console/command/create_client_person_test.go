package command

import (
	"context"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type fakeTokens struct{}

func (fakeTokens) ObtainToken(context.Context, domain.Session, string) (domain.ProductToken, *auth.ProofSigner, error) {
	return domain.ProductToken{AccessToken: "operator"}, nil, nil
}

type fakePeople struct{ created []domain.ClientPerson }

func (f *fakePeople) CreateTenantPerson(_ context.Context, _ domain.ProductToken, _ *auth.ProofSigner, p domain.ClientPerson) error {
	f.created = append(f.created, p)
	return nil
}

func TestOnlyAPlatformOperatorWithTheSecondFactorCreatesAPersonOfACustomer(t *testing.T) {
	platform, customer := ids.NewV7(), ids.NewV7()
	people := &fakePeople{}
	uc := NewCreateClientPerson(CreateClientPersonDeps{Tokens: fakeTokens{}, People: people, PlatformTenantID: platform})
	in := CreateClientPersonInput{TenantID: customer, Username: "ana", DisplayName: "Ana", Email: "ana@acme.test", Profile: "tenant-admin"}
	operator := domain.Session{Area: domain.AreaPlatform, AMR: []string{"pwd", "otp", "mfa"}}

	cases := []struct {
		name    string
		session domain.Session
		change  func(*CreateClientPersonInput)
		code    errs.Definition
	}{
		{"a customer admin", domain.Session{Area: domain.AreaTenant, AMR: operator.AMR}, nil, domain.ErrPlatformOnly},
		{"without the second factor", domain.Session{Area: domain.AreaPlatform, AMR: []string{"pwd"}}, nil, domain.ErrStepUpRequired},
		{"the platform-operator profile", operator, func(i *CreateClientPersonInput) { i.Profile = "platform-operator" }, domain.ErrInvalidPerson},
		{"the platform tenant", operator, func(i *CreateClientPersonInput) { i.TenantID = platform }, domain.ErrInvalidPerson},
		{"a bad email", operator, func(i *CreateClientPersonInput) { i.Email = "ana" }, domain.ErrInvalidPerson},
	}
	for _, c := range cases {
		changed := in
		if c.change != nil {
			c.change(&changed)
		}
		if _, err := uc.Execute(context.Background(), c.session, changed); !errs.HasCode(err, c.code) {
			t.Errorf("%s: err = %v, want %s", c.name, err, c.code.Code)
		}
	}
	if len(people.created) != 0 {
		t.Fatalf("refused requests reached Kagi: %v", people.created)
	}

	person, err := uc.Execute(context.Background(), operator, in)
	if err != nil {
		t.Fatal(err)
	}
	if len(people.created) != 1 || people.created[0].Password != person.Password || person.Profile != "tenant-admin" {
		t.Fatalf("created = %+v, answered %+v", people.created, person)
	}
}

func TestTheGeneratedPasswordHasEveryClass(t *testing.T) {
	seen := map[string]bool{}
	for range 50 {
		password, err := generatePassword()
		if err != nil {
			t.Fatal(err)
		}
		if len(password) != passwordLength || seen[password] {
			t.Fatalf("password %q is short or repeated", password)
		}
		seen[password] = true
		for _, class := range passwordClasses {
			if !strings.ContainsAny(password, class) {
				t.Fatalf("password %q lacks one of %q", password, class)
			}
		}
	}
}
