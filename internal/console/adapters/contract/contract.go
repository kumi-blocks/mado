// Package contract answers what a tenant contracted, from Kanri in SaaS or from the registry file in BYOC: one port,
// two adapters chosen by MADO_CONTRACT_SOURCE, as TENANCY_FEED chooses the feed of the products (ADR 24, section 8).
package contract

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/registry"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	SourceKanri      = "kanri"
	SourceFile       = "file"
	cacheFor         = time.Minute
	ownTenantPath    = "/kanri/v1/tenant"
	maxResponseBytes = 1 << 20
)

type Config struct {
	Source string `env:"MADO_CONTRACT_SOURCE" envDefault:"kanri"`
	File   string `env:"TENANCY_FEED_FILE" envDefault:"/etc/kumi/tenancy/tenants.json"`
}

func (c Config) Validate() error {
	if c.Source != SourceKanri && c.Source != SourceFile {
		return fmt.Errorf("MADO_CONTRACT_SOURCE is %q, want kanri or file", c.Source)
	}
	return nil
}

// NewSource builds the adapter of cfg.Source; caller reaches Kanri on behalf of the session.
func NewSource(cfg Config, caller domain.ProductCaller, c clock.Clock) (domain.ContractSource, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if cfg.Source == SourceFile {
		return &FileSource{path: cfg.File}, nil
	}
	return &KanriSource{caller: caller, clock: c, cache: map[string]cached{}}, nil
}

func buildContract(status tenancy.Status, plan *registry.PlanRef, products map[string]tenancy.Entitlement) domain.Contract {
	contract := domain.Contract{Status: string(status), Products: map[string]domain.ProductContract{}}
	if plan != nil && plan.ID != "" {
		contract.Plan = plan.ID + " v" + strconv.Itoa(plan.Version)
	}
	for name, e := range products {
		contract.Products[name] = domain.ProductContract{UsageBlocked: e.UsageBlocked}
	}
	return contract
}

// KanriSource reads GET /kanri/v1/tenant with the session's Kanri token, and keeps it a minute per session.
type KanriSource struct {
	caller domain.ProductCaller
	clock  clock.Clock
	mu     sync.Mutex
	cache  map[string]cached
}

type cached struct {
	contract domain.Contract
	readAt   time.Time
}

type ownTenant struct {
	Name     string                         `json:"name"`
	Status   tenancy.Status                 `json:"status"`
	Plan     registry.PlanRef               `json:"plan"`
	Products map[string]tenancy.Entitlement `json:"products"`
}

func (k *KanriSource) ReadContract(ctx context.Context, s domain.Session) (domain.Contract, error) {
	key := hex.EncodeToString(s.IDHash)
	now := k.clock.Now()
	k.mu.Lock()
	if c, ok := k.cache[key]; ok && now.Sub(c.readAt) < cacheFor {
		k.mu.Unlock()
		return c.contract, nil
	}
	k.mu.Unlock()
	resp, err := k.caller.CallProduct(ctx, s, domain.ProductRequest{Service: domain.ServiceKanri, Method: http.MethodGet,
		Path: ownTenantPath, Header: http.Header{"Accept": {"application/json"}}})
	if err != nil {
		return domain.Contract{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return domain.Contract{}, errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kanri answered %d for the tenant", resp.StatusCode))
	}
	var body ownTenant
	if err = json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&body); err != nil {
		return domain.Contract{}, fmt.Errorf("read the tenant from Kanri: %w", err)
	}
	contract := buildContract(body.Status, &body.Plan, body.Products)
	contract.Name = body.Name
	k.mu.Lock()
	defer k.mu.Unlock()
	for id, c := range k.cache {
		if now.Sub(c.readAt) >= cacheFor {
			delete(k.cache, id)
		}
	}
	k.cache[key] = cached{contract: contract, readAt: now}
	return contract, nil
}

// FileSource reads the tenants.json of the installation at each call: the file is small and changes by hand.
type FileSource struct {
	path string
}

func (f *FileSource) ReadContract(_ context.Context, s domain.Session) (domain.Contract, error) {
	records, err := registry.ReadFile(f.path)
	if err != nil {
		return domain.Contract{}, err
	}
	for _, r := range records {
		if r.TenantID == s.TenantID {
			return buildContract(r.Status, r.Plan, r.Products), nil
		}
	}
	return domain.Contract{Products: map[string]domain.ProductContract{}}, nil
}
