package openapi

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/kumi-blocks/mado/contracts"
	"github.com/kumi-blocks/mado/internal/console/domain"
)

var services = []string{domain.ServiceKagi, domain.ServiceKanri, domain.ServiceKura, domain.ServiceNagare, domain.ServiceKiroku}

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
	var withMFA, anyToken []string
	for _, op := range ops {
		perService[op.Service]++
		if op.NeedsMFA {
			withMFA = append(withMFA, op.Service+"."+op.ID)
		}
		if op.ID == "" {
			t.Errorf("%+v has no id", op)
		}
		if op.Permission == "" {
			anyToken = append(anyToken, op.Service+"."+op.ID)
		}
	}
	for _, s := range services {
		if perService[s] == 0 {
			t.Errorf("%s has no operation", s)
		}
	}
	for _, name := range []string{"kura.createTransaction", "kanri.suspendTenant", "kanri.reactivateTenant",
		"kanri.requestTenantClose", "kanri.approveTenantClose"} {
		if !slices.Contains(withMFA, name) {
			t.Errorf("%s does not ask for the second factor", name)
		}
	}
	for _, name := range withMFA {
		if !strings.HasPrefix(name, "kura.") && !strings.HasPrefix(name, "kanri.") {
			t.Errorf("%s asks for the second factor outside Kura and the tenant lifecycle", name)
		}
	}
	if !slices.Equal(anyToken, []string{"kagi.getScopeCatalog"}) {
		t.Errorf("operations open to any token = %v", anyToken)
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

func TestPublicOperationsStayOutAndAnyTokenOperationsComeIn(t *testing.T) {
	raw := []byte(`
paths:
  /v1/public:
    get:
      operationId: readPublic
  /v1/either:
    get:
      operationId: readEither
      security:
        - bearerAuth: [x:y:read]
        - bearerAuth: [x:z:read]
  /v1/catalog:
    get:
      operationId: readCatalog
      security:
        - bearerAuth: []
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
	if len(ops) != 2 || ops[0].ID != "readCatalog" || ops[0].Permission != "" || ops[1].ID != "readPrivate" {
		t.Fatalf("ops = %+v", ops)
	}
}
