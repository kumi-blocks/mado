package command

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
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

type logoBody struct {
	Version string `json:"version"`
}

type brandingBody struct {
	DisplayName string    `json:"display_name"`
	Logo        *logoBody `json:"logo"`
	LogoDark    *logoBody `json:"logo_dark"`
}

// settingsChanges are Kagi's writes after which the tenant's settings are read again.
var settingsChanges = map[string]bool{
	"kagi.updateBranding": true, "kagi.replaceBrandingLogo": true, "kagi.deleteBrandingLogo": true, "kagi.updateSystemSettings": true,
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
		settings.Brand = domain.Brand{DisplayName: brand.DisplayName, LogoURL: buildLogoURL(domain.LogoLight, brand.Logo),
			LogoDarkURL: buildLogoURL(domain.LogoDark, brand.LogoDark)}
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

// buildLogoURL is the logo through the console's proxy, with its version, so the browser keeps it until it changes
// (ADR 33, 4.4).
func buildLogoURL(variant string, logo *logoBody) string {
	if logo == nil || logo.Version == "" {
		return ""
	}
	return "/api/kagi" + brandingPath + "/logo/" + variant + "?v=" + url.QueryEscape(logo.Version)
}

// ForgetOnChange wraps the caller of the proxy: after a write of Kagi's that changes the tenant's settings, the next
// read goes to Kagi again, so the person sees the new brand or time zone at once.
func (t *TenantSettings) ForgetOnChange(next domain.ProductCaller) domain.ProductCaller {
	return settingsWatch{next: next, settings: t}
}

type settingsWatch struct {
	next     domain.ProductCaller
	settings *TenantSettings
}

func (w settingsWatch) CallProduct(ctx context.Context, s domain.Session, r domain.ProductRequest) (*http.Response, error) {
	resp, err := w.next.CallProduct(ctx, s, r)
	if err == nil && settingsChanges[r.Operation] && resp.StatusCode < http.StatusMultipleChoices {
		w.settings.mu.Lock()
		delete(w.settings.tenant, s.TenantID)
		w.settings.mu.Unlock()
	}
	return resp, err
}
