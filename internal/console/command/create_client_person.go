package command

import (
	"context"
	"crypto/rand"
	"math/big"
	"net/mail"
	"strings"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	passwordLength = 20
	kagiService    = "kagi"
)

var passwordClasses = []string{"ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%*-_=+?"}

type TokenSource interface {
	ObtainToken(ctx context.Context, s domain.Session, service string) (domain.ProductToken, *auth.ProofSigner, error)
}

type CreateClientPersonDeps struct {
	Tokens           TokenSource
	People           domain.TenantPeople
	PlatformTenantID ids.UUID
}

type CreateClientPersonInput struct {
	TenantID    ids.UUID
	Username    string
	DisplayName string
	Email       string
	Profile     string
}

// CreateClientPerson lets a platform operator, with the second factor, create a person in a customer tenant: only
// create, only tenant-admin or auditor, with a password the console generates and shows once (ADR 24, section 13.6).
type CreateClientPerson struct {
	deps CreateClientPersonDeps
}

func NewCreateClientPerson(deps CreateClientPersonDeps) *CreateClientPerson {
	return &CreateClientPerson{deps: deps}
}

func (uc *CreateClientPerson) Execute(ctx context.Context, s domain.Session, in CreateClientPersonInput) (domain.ClientPerson, error) {
	if s.Area != domain.AreaPlatform {
		return domain.ClientPerson{}, errs.New(domain.ErrPlatformOnly, "only platform operators create people of other tenants")
	}
	if !s.HasMFA() {
		return domain.ClientPerson{}, errs.New(domain.ErrStepUpRequired, "creating a person of a customer needs the second factor")
	}
	person, err := uc.buildPerson(in)
	if err != nil {
		return domain.ClientPerson{}, err
	}
	token, proof, err := uc.deps.Tokens.ObtainToken(ctx, s, kagiService)
	if err != nil {
		return domain.ClientPerson{}, err
	}
	if err = uc.deps.People.CreateTenantPerson(ctx, token, proof, person); err != nil {
		return domain.ClientPerson{}, err
	}
	return person, nil
}

func (uc *CreateClientPerson) buildPerson(in CreateClientPersonInput) (domain.ClientPerson, error) {
	person := domain.ClientPerson{TenantID: in.TenantID, Username: strings.TrimSpace(in.Username),
		DisplayName: strings.TrimSpace(in.DisplayName), Email: strings.TrimSpace(in.Email), Profile: in.Profile}
	switch {
	case person.TenantID.IsNil() || person.TenantID == uc.deps.PlatformTenantID:
		return person, errs.New(domain.ErrInvalidPerson, "choose a customer tenant")
	case person.Username == "":
		return person, errs.New(domain.ErrInvalidPerson, "username is required")
	case !domain.IsClientProfile(person.Profile):
		return person, errs.New(domain.ErrInvalidPerson, "profile must be tenant-admin or auditor")
	}
	if _, err := mail.ParseAddress(person.Email); err != nil {
		return person, errs.New(domain.ErrInvalidPerson, "email is not valid")
	}
	password, err := generatePassword()
	if err != nil {
		return person, err
	}
	person.Password = password
	return person, nil
}

// generatePassword draws one character of each class, so it meets a policy that asks for all of them, and fills
// the rest from every class.
func generatePassword() (string, error) {
	all := strings.Join(passwordClasses, "")
	out := make([]byte, 0, passwordLength)
	for i := range passwordLength {
		set := all
		if i < len(passwordClasses) {
			set = passwordClasses[i]
		}
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(set))))
		if err != nil {
			return "", err
		}
		out = append(out, set[n.Int64()])
	}
	for i := len(out) - 1; i > 0; i-- {
		j, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", err
		}
		out[i], out[j.Int64()] = out[j.Int64()], out[i]
	}
	return string(out), nil
}
