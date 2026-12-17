package openapi

import (
	"net/http"
	"testing"

	"github.com/kumi-blocks/mado/contracts"
	"github.com/kumi-blocks/mado/internal/console/domain"
)

var services = []string{domain.ServiceKagi, domain.ServiceKanri, domain.ServiceKura, domain.ServiceNagare}

// The real contracts load into one catalog without conflicting patterns.
func TestTheProductContractsLoadIntoTheCatalog(t *testing.T) {
	ops, err := ReadOperations(contracts.FS, services)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = domain.NewCatalog(ops); err != nil {
		t.Fatal(err)
	}
	perService := map[string]int{}
	var money []string
	for _, op := range ops {
		perService[op.Service]++
		if op.Money {
			money = append(money, op.Service+"."+op.ID)
		}
		if op.Permission == "" || op.ID == "" {
			t.Errorf("%+v has no permission or id", op)
		}
	}
	for _, s := range services {
		if perService[s] == 0 {
			t.Errorf("%s has no operation", s)
		}
	}
	if len(money) == 0 {
		t.Error("no Kura operation is marked as money")
	}
	for _, name := range money {
		if name[:5] != "kura." {
			t.Errorf("%s is money outside Kura", name)
		}
	}
}

func TestTheOwnTenantOfKanriIsInTheCatalog(t *testing.T) {
	ops, err := ReadOperations(contracts.FS, []string{domain.ServiceKanri})
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := domain.NewCatalog(ops)
	if err != nil {
		t.Fatal(err)
	}
	op, ok := catalog.FindOperation(domain.ServiceKanri, http.MethodGet, "/kanri/v1/tenant")
	if !ok || op.ID != "getOwnTenant" {
		t.Fatalf("op = %+v, %v", op, ok)
	}
}

func TestAnOperationWithoutScopeIsNotForwarded(t *testing.T) {
	raw := []byte(`
paths:
  /v1/public:
    get:
      operationId: readPublic
  /v1/private:
    get:
      operationId: readPrivate
      security:
        - bearerAuth: [x:y:read]
`)
	ops, err := parseOperations("x", raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(ops) != 1 || ops[0].ID != "readPrivate" {
		t.Fatalf("ops = %+v", ops)
	}
}
