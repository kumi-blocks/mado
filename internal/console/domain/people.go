package domain

import (
	"context"
	"slices"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// ClientProfiles are the profiles a platform operator may give to a person of a customer tenant: never
// platform-operator (ADR 24, section 13.6).
var ClientProfiles = []string{"tenant-admin", "auditor"}

// ClientPerson is a person a platform operator creates in a customer tenant, with a password the console generated.
type ClientPerson struct {
	TenantID    ids.UUID
	Username    string
	DisplayName string
	Email       string
	Profile     string
	Password    string
}

func IsClientProfile(profile string) bool { return slices.Contains(ClientProfiles, profile) }

// TenantPeople creates a person in a customer tenant on behalf of a platform operator, with the operator's Kagi token.
type TenantPeople interface {
	CreateTenantPerson(ctx context.Context, operator ProductToken, proof *auth.ProofSigner, person ClientPerson) error
}
