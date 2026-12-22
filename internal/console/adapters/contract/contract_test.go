package contract

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type kanriAnswer string

func (a kanriAnswer) CallProduct(context.Context, domain.Session, domain.ProductRequest) (*http.Response, error) {
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(string(a)))}, nil
}

func TestTheTenantOfKanriBecomesTheContract(t *testing.T) {
	effective := time.Date(2026, 12, 22, 12, 2, 0, 0, time.UTC)
	for name, c := range map[string]struct {
		body string
		want domain.Contract
	}{
		"extensions apart from products": {`{"name":"Acme","kind":"saas","status":"active","plan":{"id":"growth","version":3},"products":{"kura":{}},
			"extensions":{"kiroku":{"enabled":true,"desired":false,"effective_at":"2026-12-22T12:02:00Z"},"nagare":{"enabled":false,"desired":false,"effective_at":null}}}`,
			domain.Contract{Name: "Acme", Kind: tenancy.KindSaaS, Status: "active", Plan: "growth v3", Products: map[string]domain.ProductContract{"kura": {}},
				Extensions: map[string]domain.ExtensionSwitch{"kiroku": {Enabled: true, EffectiveAt: &effective}, "nagare": {}}}},
		"the format of before": {`{"name":"Acme","status":"active","plan":{"id":"growth","version":3},"products":{"kura":{},"kiroku":{}}}`,
			domain.Contract{Name: "Acme", Kind: tenancy.KindSaaS, Status: "active", Plan: "growth v3", Products: map[string]domain.ProductContract{"kura": {}},
				Extensions: map[string]domain.ExtensionSwitch{"kiroku": {Enabled: true, Desired: true}}}},
		"a byoc account": {`{"name":"Acme","kind":"byoc","status":"active","plan":{"id":"growth","version":3},"products":{"kura":{}},
			"extensions":{"kiroku":{"enabled":true,"desired":true,"always_on":true}}}`,
			domain.Contract{Name: "Acme", Kind: tenancy.KindBYOC, Status: "active", Plan: "growth v3", Products: map[string]domain.ProductContract{"kura": {}},
				Extensions: map[string]domain.ExtensionSwitch{"kiroku": {Enabled: true, Desired: true, AlwaysOn: true}}}},
	} {
		source, err := NewSource(Config{Source: SourceKanri}, kanriAnswer(c.body), clock.System())
		if err != nil {
			t.Fatal(err)
		}
		got, err := source.ReadContract(context.Background(), domain.Session{IDHash: []byte(name)})
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: contract = %+v, %v, want %+v", name, got, err, c.want)
		}
	}
}

func TestTheTenantsFileOfAnInstallationHasItsExtensionsAlwaysOn(t *testing.T) {
	tenant := ids.NewV7()
	path := filepath.Join(t.TempDir(), "tenants.json")
	if err := os.WriteFile(path, []byte(`[{"tenant_id":"`+tenant.String()+`","version":2,"status":"active","status_reason":null,
		"products":{"kura":{"rate":null,"resource_limits":{},"usage_blocked":false}},
		"extensions":{"kiroku":{"rate":null,"resource_limits":{},"always_on":true}},"updated_at":"2026-12-17T00:00:00Z"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	source, err := NewSource(Config{Source: SourceFile, File: path}, nil, clock.System())
	if err != nil {
		t.Fatal(err)
	}
	got, err := source.ReadContract(context.Background(), domain.Session{TenantID: tenant})
	if err != nil {
		t.Fatal(err)
	}
	if want := map[string]domain.ExtensionSwitch{"kiroku": {Enabled: true, Desired: true, AlwaysOn: true}}; !reflect.DeepEqual(got.Extensions, want) {
		t.Errorf("extensions = %+v, want %+v", got.Extensions, want)
	}
	if _, ok := got.Products["kura"]; !ok || len(got.Products) != 1 {
		t.Errorf("products = %+v, want only kura", got.Products)
	}
}
