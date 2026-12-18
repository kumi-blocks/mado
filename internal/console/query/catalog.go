package query

import "github.com/kumi-blocks/mado/internal/console/domain"

// ConsoleCatalog is what the profile editor builds its preview from, without calling a product: the operation each
// page calls with its scope (ADR 32, point 4).
type ConsoleCatalog struct {
	Operations []domain.Operation
}

type ReadCatalog struct {
	catalog *domain.Catalog
}

func NewReadCatalog(catalog *domain.Catalog) *ReadCatalog {
	return &ReadCatalog{catalog: catalog}
}

// Execute answers the operations of the services the area of the session may reach.
func (q *ReadCatalog) Execute(s domain.Session) ConsoleCatalog {
	out := ConsoleCatalog{Operations: []domain.Operation{}}
	for _, service := range q.catalog.ListServices() {
		if domain.IsReachable(s.Area, service) {
			out.Operations = append(out.Operations, q.catalog.ListOperations(service)...)
		}
	}
	return out
}
