package query

import (
	"slices"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// ConsoleCatalog is what the profile editor builds its grid and its preview from, without calling a product: the
// operation each page calls with its scope, and what each product declares of its scopes (ADR 32, point 4).
type ConsoleCatalog struct {
	Operations []domain.Operation
	Scopes     []domain.ScopeDeclaration
}

type ReadCatalog struct {
	catalog *domain.Catalog
	scopes  []domain.ScopeDeclaration
}

func NewReadCatalog(catalog *domain.Catalog, scopes []domain.ScopeDeclaration) *ReadCatalog {
	return &ReadCatalog{catalog: catalog, scopes: scopes}
}

// Execute answers the operations and scopes of the services the area of the session may reach.
func (q *ReadCatalog) Execute(s domain.Session) ConsoleCatalog {
	out := ConsoleCatalog{Operations: []domain.Operation{}, Scopes: []domain.ScopeDeclaration{}}
	var reached []string
	for _, service := range q.catalog.ListServices() {
		if domain.IsReachable(s.Area, service) {
			reached = append(reached, service)
			out.Operations = append(out.Operations, q.catalog.ListOperations(service)...)
		}
	}
	for _, d := range q.scopes {
		if slices.Contains(reached, d.Module) {
			out.Scopes = append(out.Scopes, d)
		}
	}
	return out
}
