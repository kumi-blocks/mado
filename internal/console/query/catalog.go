package query

import (
	"github.com/kumi-blocks/libs/kumi-auth/go/auth"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// ConsoleCatalog is what the contracts say without calling a product: the operation each page calls with its scope, for
// the preview of the profile editor (ADR 32, point 4), and who calls each scope (ADR 42, section 7).
type ConsoleCatalog struct {
	Operations []domain.Operation
	Scopes     []domain.Scope
}

type ReadCatalog struct {
	catalog *domain.Catalog
	scopes  []domain.Scope
}

func NewReadCatalog(catalog *domain.Catalog, scopes []domain.Scope) *ReadCatalog {
	return &ReadCatalog{catalog: catalog, scopes: scopes}
}

// Execute answers the operations the session is a caller of, and the scopes of every installed service. A customer does
// not see the ones of the installation: they touch nothing of its tenant.
func (q *ReadCatalog) Execute(s domain.Session) ConsoleCatalog {
	out := ConsoleCatalog{Operations: []domain.Operation{}, Scopes: []domain.Scope{}}
	for _, service := range q.catalog.ListServices() {
		if !domain.IsReachable(s.Area, service) {
			continue
		}
		for _, op := range q.catalog.ListOperations(service) {
			if op.Takes(s.Area) {
				out.Operations = append(out.Operations, op)
			}
		}
	}
	for _, scope := range q.scopes {
		if s.Area == domain.AreaPlatform || scope.Tenant != auth.ReachInstallation {
			out.Scopes = append(out.Scopes, scope)
		}
	}
	return out
}
