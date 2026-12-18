package command

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	systemSettingsPath  = "/v1/system-settings"
	brandingPath        = "/v1/branding"
	settingsFreshFor    = time.Minute
	maxSettingsBodySize = 64 << 10
)

type systemSettingsBody struct {
	TimeZone string `json:"time_zone"`
}

type brandingBody struct {
	DisplayName string `json:"display_name"`
	LogoURL     string `json:"logo_url"`
	LogoDarkURL string `json:"logo_dark_url"`
}

type cachedTenantSettings struct {
	settings domain.TenantSettings
	readAt   time.Time
}

// TenantSettings reads the tenant's time zone and brand from Kagi with the session's own token, as any token of the
// tenant may read them (ADR 32, answers), and keeps them a minute per tenant. A part Kagi cannot answer falls back
// to the default and is read again on the next call.
type TenantSettings struct {
	caller domain.ProductCaller
	now    func() time.Time
	logger *slog.Logger

	mu     sync.Mutex
	tenant map[ids.UUID]cachedTenantSettings
}

func NewTenantSettings(caller domain.ProductCaller, now func() time.Time, logger *slog.Logger) *TenantSettings {
	return &TenantSettings{caller: caller, now: now, logger: logger, tenant: map[ids.UUID]cachedTenantSettings{}}
}

func (t *TenantSettings) ReadTenantSettings(ctx context.Context, s domain.Session) (domain.TenantSettings, error) {
	t.mu.Lock()
	cached, ok := t.tenant[s.TenantID]
	t.mu.Unlock()
	if ok && t.now().Sub(cached.readAt) < settingsFreshFor {
		return cached.settings, nil
	}
	settings, complete := domain.TenantSettings{TimeZone: domain.DefaultTimeZone}, true
	var system systemSettingsBody
	if err := t.readJSON(ctx, s, systemSettingsPath, "kagi.getSystemSettings", &system); err != nil {
		complete = false
		t.logger.WarnContext(ctx, "read the tenant's time zone; the default applies", "error", err)
	} else if system.TimeZone != "" {
		settings.TimeZone = system.TimeZone
	}
	var brand brandingBody
	if err := t.readJSON(ctx, s, brandingPath, "kagi.getBranding", &brand); err != nil {
		complete = false
		t.logger.WarnContext(ctx, "read the tenant's brand; the console shows none", "error", err)
	} else {
		settings.Brand = domain.Brand{DisplayName: brand.DisplayName, LogoURL: brand.LogoURL, LogoDarkURL: brand.LogoDarkURL}
	}
	if complete {
		t.mu.Lock()
		t.tenant[s.TenantID] = cachedTenantSettings{settings: settings, readAt: t.now()}
		t.mu.Unlock()
	}
	return settings, nil
}

func (t *TenantSettings) readJSON(ctx context.Context, s domain.Session, path, operation string, out any) error {
	resp, err := t.caller.CallProduct(ctx, s, domain.ProductRequest{Service: domain.ServiceKagi, Method: http.MethodGet,
		Path: path, Header: http.Header{"Accept": {"application/json"}}, Operation: operation})
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("kagi answered %d to %s", resp.StatusCode, path)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, maxSettingsBodySize)).Decode(out)
}
