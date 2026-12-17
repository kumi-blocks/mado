// Package query answers what the console shows: who is signed in and what the tenant and the person may use.
package query

import (
	"context"
	"log/slog"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// TokenSource answers the token of a product for a session.
type TokenSource interface {
	ObtainToken(ctx context.Context, s domain.Session, service string) (domain.ProductToken, *auth.ProofSigner, error)
}

type ReadMeDeps struct {
	Contracts domain.ContractSource
	Tokens    TokenSource
	Catalog   *domain.Catalog
	Installed []string
	Logger    *slog.Logger
}

type Me struct {
	Session             domain.Session
	TenantName          string
	Capabilities        domain.Capabilities
	ContractUnavailable bool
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
	me := Me{Session: s}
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
	}
	scopes := map[string][]string{}
	for _, service := range domain.ListVisibleServices(s.Area, q.deps.Installed, contract) {
		token, _, err := q.deps.Tokens.ObtainToken(ctx, s, service)
		if errs.HasCode(err, domain.ErrSessionRequired) {
			return Me{}, err
		}
		if err != nil {
			q.deps.Logger.WarnContext(ctx, "obtain a product token", "service", service, "error", err)
			continue
		}
		scopes[service] = token.Scopes
	}
	me.TenantName = contract.Name
	me.Capabilities = domain.BuildCapabilities(s.Area, q.deps.Installed, contract, q.deps.Catalog, scopes)
	return me, nil
}
