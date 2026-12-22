// Package query answers what the console shows: who is signed in and what the tenant and the person may use.
package query

import (
	"context"
	"log/slog"
	"slices"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// TokenSource answers the token of a product for a session.
type TokenSource interface {
	ObtainToken(ctx context.Context, s domain.Session, service string) (domain.ProductToken, *auth.ProofSigner, error)
}

type ReadMeDeps struct {
	Contracts domain.ContractSource
	Settings  domain.TenantSettingsSource
	Tokens    TokenSource
	Catalog   *domain.Catalog
	Installed []string
	// OwnInstallation is a console the customer runs, which reads the contract from the registry file (ADR 39).
	OwnInstallation bool
	Clock           clock.Clock
	Logger          *slog.Logger
}

type Me struct {
	Session             domain.Session
	TenantName          string
	TenantKind          tenancy.Kind
	OwnInstallation     bool
	Capabilities        domain.Capabilities
	ContractUnavailable bool
	// MFARequired is the tenant's policy, from Kagi's token: off, no step-up is asked for (ADR 32).
	MFARequired bool
	TimeZone    string
	Brand       domain.Brand
	// Scopes are the person's, from the tokens of the products the session reaches; the profile editor offers only these.
	Scopes []string
}

type ReadMe struct {
	deps ReadMeDeps
}

func NewReadMe(deps ReadMeDeps) *ReadMe {
	return &ReadMe{deps: deps}
}

// Execute crosses contracted, installed and granted (ADR 24, section 8). A contract that cannot be read leaves only
// the organization in the menu, and says so, instead of locking the person out of the console.
func (q *ReadMe) Execute(ctx context.Context, s domain.Session) (Me, error) {
	me := Me{Session: s, TenantKind: tenancy.KindPlatform, OwnInstallation: q.deps.OwnInstallation}
	var contract domain.Contract
	if s.Area == domain.AreaTenant {
		var err error
		contract, err = q.deps.Contracts.ReadContract(ctx, s)
		if errs.HasCode(err, domain.ErrSessionRequired) {
			return Me{}, err
		}
		if err != nil {
			q.deps.Logger.WarnContext(ctx, "read the tenant contract", "tenant_id", s.TenantID.String(), "error", err)
			me.ContractUnavailable = true
		}
		me.TenantKind = contract.Kind
	}
	scopes := map[string][]string{}
	me.MFARequired = true
	for _, service := range domain.ListVisibleServices(s.Area, q.deps.Installed, contract) {
		token, _, err := q.deps.Tokens.ObtainToken(ctx, s, service)
		if errs.HasCode(err, domain.ErrSessionRequired) || errs.HasCode(err, domain.ErrAddressNotAllowed) {
			return Me{}, err
		}
		if err != nil {
			q.deps.Logger.WarnContext(ctx, "obtain a product token", "service", service, "error", err)
			continue
		}
		scopes[service] = token.Scopes
		me.Scopes = append(me.Scopes, token.Scopes...)
		if service == domain.ServiceKagi && token.IsMFAOptional() {
			me.MFARequired = false
		}
	}
	slices.Sort(me.Scopes)
	me.Scopes = slices.Compact(me.Scopes)
	settings, err := q.deps.Settings.ReadTenantSettings(ctx, s)
	if err != nil {
		return Me{}, err
	}
	me.TimeZone, me.Brand = settings.ReadTimeZone(), settings.Brand
	me.TenantName = contract.Name
	me.Capabilities = domain.BuildCapabilities(s.Area, q.deps.Installed, contract, q.deps.Catalog, scopes, q.deps.Clock.Now())
	return me, nil
}
