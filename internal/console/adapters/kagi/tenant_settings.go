package kagi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"sync"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// The settings Kagi keeps for every person of a tenant, read as the platform's console client, since a person may
// have none of the scopes that read them (ADR 32, point 5). The path and fields are this file's alone, so they follow
// Kagi's contract in one place. A Kagi without the route answers 404, and the console then applies no list, the
// default time zone and no brand.
const (
	pathTenantSettings  = "/v1/console/tenants/%s/settings"
	settingsFreshFor    = time.Minute
	settingsStaleUpTo   = 5 * time.Minute
	allowlistKeyConsole = "console"
)

type allowlistEntry struct {
	CIDR  string `json:"cidr"`
	Label string `json:"label"`
}

type tenantSettingsResponse struct {
	IPAllowlist map[string][]allowlistEntry `json:"ip_allowlist"`
	TimeZone    string                      `json:"time_zone"`
	Brand       struct {
		DisplayName string `json:"display_name"`
		LogoURL     string `json:"logo_url"`
		LogoDarkURL string `json:"logo_dark_url"`
	} `json:"brand"`
}

func (c *Client) ReadTenantSettings(ctx context.Context, tenantID ids.UUID) (domain.TenantSettings, error) {
	d, err := c.discover(ctx)
	if err != nil {
		return domain.TenantSettings{}, err
	}
	assertion, err := c.signAssertion(ctx, signInClientID, []string{d.Issuer}, nil)
	if err != nil {
		return domain.TenantSettings{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.issuer+fmt.Sprintf(pathTenantSettings, tenantID), nil)
	if err != nil {
		return domain.TenantSettings{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set(signInAssertionHeader, assertion)
	resp, err := c.http.Do(req)
	if err != nil {
		return domain.TenantSettings{}, errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi's tenant settings did not answer"), err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNotFound {
		return domain.TenantSettings{}, nil
	}
	if resp.StatusCode >= 300 {
		return domain.TenantSettings{}, errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi answered %d to the tenant settings", resp.StatusCode))
	}
	var body tenantSettingsResponse
	if err = json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&body); err != nil {
		return domain.TenantSettings{}, errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi's tenant settings answered no JSON"), err)
	}
	return body.buildSettings()
}

// buildSettings refuses a list it cannot read whole: applying part of it could lock out the addresses it names.
func (b tenantSettingsResponse) buildSettings() (domain.TenantSettings, error) {
	settings := domain.TenantSettings{TimeZone: b.TimeZone, Brand: domain.Brand{DisplayName: b.Brand.DisplayName,
		LogoURL: b.Brand.LogoURL, LogoDarkURL: b.Brand.LogoDarkURL}}
	for _, entry := range b.IPAllowlist[allowlistKeyConsole] {
		prefix, err := netip.ParsePrefix(entry.CIDR)
		if err != nil {
			return domain.TenantSettings{}, errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi listed %q, which is not a CIDR", entry.CIDR))
		}
		settings.ConsoleAllowlist = append(settings.ConsoleAllowlist, prefix.Masked())
	}
	return settings, nil
}

// CachedTenantSettings keeps each tenant's settings for a minute. When Kagi does not answer, the last ones read stay
// in use for up to five minutes, the life of a token, and then the console stops instead of dropping the list.
type CachedTenantSettings struct {
	source domain.TenantSettingsSource
	now    func() time.Time
	logger *slog.Logger

	mu      sync.Mutex
	entries map[ids.UUID]cachedSettings
}

type cachedSettings struct {
	settings domain.TenantSettings
	readAt   time.Time
}

func NewCachedTenantSettings(source domain.TenantSettingsSource, now func() time.Time, logger *slog.Logger) *CachedTenantSettings {
	return &CachedTenantSettings{source: source, now: now, logger: logger, entries: map[ids.UUID]cachedSettings{}}
}

func (c *CachedTenantSettings) ReadTenantSettings(ctx context.Context, tenantID ids.UUID) (domain.TenantSettings, error) {
	now := c.now()
	c.mu.Lock()
	entry, ok := c.entries[tenantID]
	c.mu.Unlock()
	if ok && now.Sub(entry.readAt) < settingsFreshFor {
		return entry.settings, nil
	}
	settings, err := c.source.ReadTenantSettings(ctx, tenantID)
	if err != nil {
		if ok && now.Sub(entry.readAt) < settingsStaleUpTo {
			c.logger.WarnContext(ctx, "read the tenant settings; the last ones stay", "tenant_id", tenantID.String(), "error", err)
			return entry.settings, nil
		}
		return domain.TenantSettings{}, err
	}
	c.mu.Lock()
	c.entries[tenantID] = cachedSettings{settings: settings, readAt: now}
	c.mu.Unlock()
	return settings, nil
}
