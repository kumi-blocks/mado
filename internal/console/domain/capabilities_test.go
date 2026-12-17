package domain

import (
	"net/http"
	"slices"
	"testing"
)

var testOperations = []Operation{
	{Service: ServiceKagi, ID: "listUsers", Method: http.MethodGet, Path: "/v1/users", Permission: "kagi:users:read"},
	{Service: ServiceKagi, ID: "createUser", Method: http.MethodPost, Path: "/v1/users", Permission: "kagi:users:write"},
	{Service: ServiceKanri, ID: "getOwnTenant", Method: http.MethodGet, Path: "/kanri/v1/tenant", Permission: "kanri:tenant:read"},
	{Service: ServiceKanri, ID: "listTenants", Method: http.MethodGet, Path: "/kanri/v1/tenants", Permission: "kanri:tenants:read"},
	{Service: ServiceKura, ID: "listLedgers", Method: http.MethodGet, Path: "/kura/v1/ledgers", Permission: "kura:ledgers:read"},
	{Service: ServiceKura, ID: "createTransaction", Method: http.MethodPost, Path: "/kura/v1/ledgers/{ledger_id}/transactions",
		Permission: "kura:transactions:write", NeedsMFA: true},
	{Service: ServiceNagare, ID: "listSubscriptions", Method: http.MethodGet, Path: "/nagare/v1/subscriptions", Permission: "nagare:subscriptions:read"},
}

var allScopes = map[string][]string{
	ServiceKagi:   {"kagi:users:read", "kagi:users:write"},
	ServiceKanri:  {"kanri:tenant:read", "kanri:tenants:read"},
	ServiceKura:   {"kura:ledgers:read", "kura:transactions:write"},
	ServiceNagare: {"nagare:subscriptions:read"},
}

func newTestCatalog(t *testing.T) *Catalog {
	t.Helper()
	catalog, err := NewCatalog(testOperations)
	if err != nil {
		t.Fatal(err)
	}
	return catalog
}

func buildContract(products ...string) Contract {
	c := Contract{Products: map[string]ProductContract{}}
	for _, p := range products {
		c.Products[p] = ProductContract{}
	}
	return c
}

// The menu follows the contract: only Kura, only Nagare, both (KUM-129, "Pronto quando").
func TestTheMenuFollowsTheContract(t *testing.T) {
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare}
	org := []string{"kagi.createUser", "kagi.listUsers", "kanri.getOwnTenant", "kanri.listTenants"}
	cases := []struct {
		name     string
		contract Contract
		want     []string
	}{
		{"only kura", buildContract(ServiceKura), append(slices.Clone(org), "kura.createTransaction", "kura.listLedgers")},
		{"only nagare", buildContract(ServiceNagare), append(slices.Clone(org), "nagare.listSubscriptions")},
		{"kura and nagare", buildContract(ServiceKura, ServiceNagare),
			append(slices.Clone(org), "kura.createTransaction", "kura.listLedgers", "nagare.listSubscriptions")},
		{"nothing contracted", buildContract(), org},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := BuildCapabilities(AreaTenant, installed, c.contract, newTestCatalog(t), allScopes)
			want := slices.Sorted(slices.Values(c.want))
			if !slices.Equal(got.Operations, want) {
				t.Errorf("operations = %v, want %v", got.Operations, want)
			}
		})
	}
}

func TestAContractedProductThatIsNotInstalledStaysOutOfTheMenu(t *testing.T) {
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceNagare}, buildContract(ServiceKura, ServiceNagare),
		newTestCatalog(t), allScopes)
	if slices.Contains(got.Operations, "kura.listLedgers") {
		t.Errorf("operations = %v, want no kura", got.Operations)
	}
	want := []ProductView{{Name: ServiceKura, Contracted: true}, {Name: ServiceNagare, Installed: true, Contracted: true}}
	if !slices.Equal(got.Products, want) {
		t.Errorf("products = %+v, want %+v", got.Products, want)
	}
}

func TestTheScopesOfThePersonHideWhatTheyCannotCall(t *testing.T) {
	scopes := map[string][]string{ServiceKagi: {"kagi:users:read"}, ServiceKura: {"kura:ledgers:read"}}
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceKura}, buildContract(ServiceKura), newTestCatalog(t), scopes)
	if want := []string{"kagi.listUsers", "kura.listLedgers"}; !slices.Equal(got.Operations, want) {
		t.Errorf("operations = %v, want %v", got.Operations, want)
	}
}

func TestThePlatformAreaNeverReachesCustomerProducts(t *testing.T) {
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare}
	got := BuildCapabilities(AreaPlatform, installed, buildContract(ServiceKura, ServiceNagare), newTestCatalog(t), allScopes)
	for _, op := range got.Operations {
		if op[:4] != "kagi" && op[:5] != "kanri" {
			t.Errorf("platform area offers %s", op)
		}
	}
	if len(got.Products) != 0 {
		t.Errorf("products = %v, want none", got.Products)
	}
}

func TestTheCatalogMatchesOnlyDeclaredOperations(t *testing.T) {
	catalog := newTestCatalog(t)
	op, ok := catalog.FindOperation(ServiceKura, http.MethodPost, "/kura/v1/ledgers/0199/transactions")
	if !ok || op.ID != "createTransaction" || !op.NeedsMFA {
		t.Fatalf("op = %+v, %v", op, ok)
	}
	for _, c := range []struct{ service, method, path string }{
		{ServiceKura, http.MethodDelete, "/kura/v1/ledgers"},
		{ServiceKura, http.MethodGet, "/kura/v1/accounts"},
		{ServiceKura, http.MethodGet, "/kura/v1/../v1/ledgers"},
		{ServiceKiroku, http.MethodGet, "/kiroku/v1/entries"},
		{ServiceNagare, http.MethodGet, "/kura/v1/ledgers"},
	} {
		if _, ok := catalog.FindOperation(c.service, c.method, c.path); ok {
			t.Errorf("%s %s %s matched", c.service, c.method, c.path)
		}
	}
}

func TestTheCatalogRefusesADuplicatedOperation(t *testing.T) {
	if _, err := NewCatalog(append(slices.Clone(testOperations), testOperations[0])); err == nil {
		t.Fatal("duplicate accepted")
	}
}

func TestAnOperationForAnyTokenIsOfferedWhereTheServiceIsVisible(t *testing.T) {
	catalog, err := NewCatalog([]Operation{
		{Service: ServiceKagi, ID: "getScopeCatalog", Method: http.MethodGet, Path: "/v1/scopes"},
		{Service: ServiceKura, ID: "readKuraAnything", Method: http.MethodGet, Path: "/kura/v1/anything"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceKura}, buildContract(), catalog, map[string][]string{})
	if want := []string{"kagi.getScopeCatalog"}; !slices.Equal(got.Operations, want) {
		t.Errorf("operations = %v, want %v", got.Operations, want)
	}
}
