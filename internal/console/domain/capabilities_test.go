package domain

import (
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"
)

var testNow = time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)

var (
	customers = []auth.Caller{auth.CallerPerson, auth.CallerApp}
	operators = []auth.Caller{auth.CallerOperator}
)

var testOperations = []Operation{
	{Service: ServiceKagi, ID: "listUsers", Method: http.MethodGet, Path: "/v1/users", Permission: "kagi:users:read", Callers: customers},
	{Service: ServiceKagi, ID: "createUser", Method: http.MethodPost, Path: "/v1/users", Permission: "kagi:users:write", Callers: customers},
	{Service: ServiceKanri, ID: "getOwnTenant", Method: http.MethodGet, Path: "/kanri/v1/tenant", Permission: "kanri:tenant:read", Callers: customers},
	{Service: ServiceKanri, ID: "listTenants", Method: http.MethodGet, Path: "/kanri/v1/tenants", Permission: "kanri:tenants:read", Callers: operators},
	{Service: ServiceKura, ID: "listLedgers", Method: http.MethodGet, Path: "/kura/v1/ledgers", Permission: "kura:ledgers:read", Callers: customers},
	{Service: ServiceKura, ID: "createTransaction", Method: http.MethodPost, Path: "/kura/v1/ledgers/{ledger_id}/transactions",
		Permission: "kura:transactions:write", Callers: customers, MovesMoney: true},
	{Service: ServiceNagare, ID: "listSubscriptions", Method: http.MethodGet, Path: "/nagare/v1/subscriptions", Permission: "nagare:subscriptions:read", Callers: customers},
	{Service: ServiceMamori, ID: "listDecisions", Method: http.MethodGet, Path: "/mamori/v1/decisions", Permission: "mamori:decisions:read", Callers: customers},
	{Service: ServiceMamori, ID: "createDecision", Method: http.MethodPost, Path: "/mamori/v1/decisions",
		Permission: "mamori:decisions:write", Callers: []auth.Caller{auth.CallerApp}, MovesMoney: true},
	{Service: ServiceKiroku, ID: "listEntries", Method: http.MethodGet, Path: "/kiroku/v1/entries", Permission: "kiroku:audit:read", Callers: customers},
}

var allScopes = map[string][]string{
	ServiceKagi:   {"kagi:users:read", "kagi:users:write"},
	ServiceKanri:  {"kanri:tenant:read", "kanri:tenants:read"},
	ServiceKura:   {"kura:ledgers:read", "kura:transactions:write"},
	ServiceNagare: {"nagare:subscriptions:read"},
	ServiceKiroku: {"kiroku:audit:read"},
	ServiceMamori: {"mamori:decisions:read", "mamori:decisions:write"},
}

func newTestCatalog(t *testing.T) *Catalog {
	t.Helper()
	catalog, err := NewCatalog(testOperations)
	if err != nil {
		t.Fatal(err)
	}
	return catalog
}

func buildContract(services ...string) Contract {
	c := Contract{Kind: tenancy.KindSaaS, Products: map[string]ProductContract{}, Extensions: map[string]ExtensionSwitch{}}
	for _, s := range services {
		if IsExtension(s) {
			c.Extensions[s] = ExtensionSwitch{Enabled: true, Desired: true}
			continue
		}
		c.Products[s] = ProductContract{}
	}
	return c
}

// The menu follows the contract: only Kura, only Nagare, both (KUM-129, "Pronto quando").
func TestTheMenuFollowsTheContract(t *testing.T) {
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare, ServiceMamori}
	org := []string{"kagi.createUser", "kagi.listUsers", "kanri.getOwnTenant"}
	cases := []struct {
		name     string
		contract Contract
		want     []string
	}{
		{"only kura", buildContract(ServiceKura), append(slices.Clone(org), "kura.createTransaction", "kura.listLedgers")},
		{"only nagare", buildContract(ServiceNagare), append(slices.Clone(org), "nagare.listSubscriptions")},
		{"kura and nagare", buildContract(ServiceKura, ServiceNagare),
			append(slices.Clone(org), "kura.createTransaction", "kura.listLedgers", "nagare.listSubscriptions")},
		{"only mamori, whose decisions only apps ask for", buildContract(ServiceMamori), append(slices.Clone(org), "mamori.listDecisions")},
		{"nothing contracted", buildContract(), org},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := BuildCapabilities(AreaTenant, installed, c.contract, newTestCatalog(t), allScopes, testNow)
			want := slices.Sorted(slices.Values(c.want))
			if !slices.Equal(got.Operations, want) {
				t.Errorf("operations = %v, want %v", got.Operations, want)
			}
		})
	}
}

func TestAContractedProductThatIsNotInstalledStaysOutOfTheMenu(t *testing.T) {
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceNagare}, buildContract(ServiceKura, ServiceNagare),
		newTestCatalog(t), allScopes, testNow)
	if slices.Contains(got.Operations, "kura.listLedgers") {
		t.Errorf("operations = %v, want no kura", got.Operations)
	}
	if want := []ProductView{{Name: ServiceKura, Contracted: true}}; !slices.Equal(got.Products, want) {
		t.Errorf("products = %+v, want %+v: an extension is not one", got.Products, want)
	}
	if want := []ExtensionView{{Name: ServiceNagare, Installed: true, Enabled: true}}; !slices.Equal(got.Extensions, want) {
		t.Errorf("extensions = %+v, want %+v", got.Extensions, want)
	}
}

// The screens of an extension that is off say so, and Kiroku's trail still reads, so its operations stay (ADR 41).
func TestAnExtensionThatIsOffKeepsItsOperationsAndSaysItIsOff(t *testing.T) {
	contract := buildContract(ServiceKura)
	contract.Extensions[ServiceNagare] = ExtensionSwitch{}
	contract.Extensions[ServiceKiroku] = ExtensionSwitch{}
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare, ServiceKiroku}
	got := BuildCapabilities(AreaTenant, installed, contract, newTestCatalog(t), allScopes, testNow)
	want := []ExtensionView{{Name: ServiceKiroku, Installed: true}, {Name: ServiceNagare, Installed: true}}
	if !slices.Equal(got.Extensions, want) {
		t.Errorf("extensions = %+v, want %+v", got.Extensions, want)
	}
	for _, op := range []string{"nagare.listSubscriptions", "kiroku.listEntries"} {
		if !slices.Contains(got.Operations, op) {
			t.Errorf("operations = %v, want %s", got.Operations, op)
		}
	}
}

func TestASwitchTurnsAtItsEffectiveInstant(t *testing.T) {
	effective := testNow.Add(2 * time.Minute)
	off := ExtensionSwitch{Enabled: true, EffectiveAt: &effective}
	if !off.IsOn(testNow) || !off.IsOn(effective.Add(-time.Second)) || off.IsOn(effective) {
		t.Error("an extension on its way off is on until effective_at, and off from it")
	}
	on := ExtensionSwitch{Desired: true, EffectiveAt: &effective}
	if on.IsOn(testNow) || !on.IsOn(effective) {
		t.Error("an extension on its way on is off until effective_at, and on from it")
	}
}

// A byoc customer runs its products in its own installation: our console has only its account and the trail of it.
func TestTheAccountOfAByocTenantReachesOnlyItsTrail(t *testing.T) {
	contract := buildContract(ServiceKura, ServiceNagare, ServiceKiroku)
	contract.Kind = tenancy.KindBYOC
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare, ServiceKiroku}
	if got, want := ListVisibleServices(AreaTenant, installed, contract), []string{ServiceKagi, ServiceKanri, ServiceKiroku}; !slices.Equal(got, want) {
		t.Errorf("services = %v, want %v", got, want)
	}
}

func TestTheScopesOfThePersonHideWhatTheyCannotCall(t *testing.T) {
	scopes := map[string][]string{ServiceKagi: {"kagi:users:read"}, ServiceKura: {"kura:ledgers:read"}}
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceKura}, buildContract(ServiceKura), newTestCatalog(t), scopes, testNow)
	if want := []string{"kagi.listUsers", "kura.listLedgers"}; !slices.Equal(got.Operations, want) {
		t.Errorf("operations = %v, want %v", got.Operations, want)
	}
}

func TestThePlatformAreaNeverReachesCustomerProducts(t *testing.T) {
	installed := []string{ServiceKagi, ServiceKanri, ServiceKura, ServiceNagare, ServiceKiroku}
	got := BuildCapabilities(AreaPlatform, installed, buildContract(ServiceKura, ServiceNagare), newTestCatalog(t), allScopes, testNow)
	want := []string{"kagi.createUser", "kagi.listUsers", "kanri.getOwnTenant", "kanri.listTenants", "kiroku.listEntries"}
	if !slices.Equal(got.Operations, want) {
		t.Errorf("platform area offers %v, want %v", got.Operations, want)
	}
	if IsReachable(AreaPlatform, ServiceKura) || IsReachable(AreaPlatform, ServiceNagare) || !IsReachable(AreaPlatform, ServiceKiroku) {
		t.Error("the platform area reaches Kiroku, for its own trail, and never Kura or Nagare")
	}
	if len(got.Products) != 0 || len(got.Extensions) != 0 {
		t.Errorf("products = %v, want none", got.Products)
	}
}

func TestTheCatalogMatchesOnlyDeclaredOperations(t *testing.T) {
	catalog := newTestCatalog(t)
	op, ok := catalog.FindOperation(ServiceKura, http.MethodPost, "/kura/v1/ledgers/0199/transactions")
	if !ok || op.ID != "createTransaction" || !op.MovesMoney {
		t.Fatalf("op = %+v, %v", op, ok)
	}
	for _, c := range []struct{ service, method, path string }{
		{ServiceKura, http.MethodDelete, "/kura/v1/ledgers"},
		{ServiceKura, http.MethodGet, "/kura/v1/accounts"},
		{ServiceKura, http.MethodGet, "/kura/v1/../v1/ledgers"},
		{ServiceKiroku, http.MethodGet, "/kiroku/v1/exports"},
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
	got := BuildCapabilities(AreaTenant, []string{ServiceKagi, ServiceKura}, buildContract(), catalog, map[string][]string{}, testNow)
	if want := []string{"kagi.getScopeCatalog"}; !slices.Equal(got.Operations, want) {
		t.Errorf("operations = %v, want %v", got.Operations, want)
	}
}
