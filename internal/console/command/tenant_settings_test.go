package command

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type settingsCaller struct {
	calls   []string
	answers map[string]string
}

func (c *settingsCaller) CallProduct(_ context.Context, _ domain.Session, r domain.ProductRequest) (*http.Response, error) {
	c.calls = append(c.calls, r.Path)
	body, ok := c.answers[r.Path]
	if !ok {
		return nil, errors.New("down")
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestTheTenantSettingsComeFromKagiAndAreKeptAMinute(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	caller := &settingsCaller{answers: map[string]string{"/v1/system-settings": `{"time_zone":"UTC"}`,
		"/v1/branding": `{"display_name":"Acme","logo":{"version":"abc123","content_type":"image/png","width":64,"height":64}}`}}
	settings := NewTenantSettings(caller, func() time.Time { return now }, slog.New(slog.DiscardHandler))
	s := domain.Session{TenantID: ids.NewV7()}
	got, err := settings.ReadTenantSettings(context.Background(), s)
	if err != nil || got.TimeZone != "UTC" || got.Brand.DisplayName != "Acme" || got.Brand.LogoURL != "/api/kagi/v1/branding/logo/light?v=abc123" ||
		got.Brand.LogoDarkURL != "" {
		t.Fatalf("settings = %+v, %v", got, err)
	}
	if _, _ = settings.ReadTenantSettings(context.Background(), s); len(caller.calls) != 2 {
		t.Fatalf("calls = %v, want one read of each for the minute", caller.calls)
	}
}

func TestATenantSettingKagiCannotAnswerFallsBackToTheDefault(t *testing.T) {
	caller := &settingsCaller{answers: map[string]string{"/v1/branding": `{"display_name":"Acme"}`}}
	settings := NewTenantSettings(caller, time.Now, slog.New(slog.DiscardHandler))
	s := domain.Session{TenantID: ids.NewV7()}
	got, err := settings.ReadTenantSettings(context.Background(), s)
	if err != nil || got.TimeZone != domain.DefaultTimeZone || got.Brand.DisplayName != "Acme" {
		t.Fatalf("settings = %+v, %v", got, err)
	}
	if _, _ = settings.ReadTenantSettings(context.Background(), s); len(caller.calls) != 4 {
		t.Fatalf("calls = %v, want a new read after a failure", caller.calls)
	}
}

// TestAChangeOfTheBrandIsReadAgainAtOnce: a write of Kagi's that changes the settings, through the proxy, drops the
// minute the console keeps them, so the sidebar shows a new logo on the next /bff/me.
func TestAChangeOfTheBrandIsReadAgainAtOnce(t *testing.T) {
	caller := &settingsCaller{answers: map[string]string{"/v1/system-settings": `{"time_zone":"UTC"}`, "/v1/branding": `{"display_name":"Acme"}`,
		"/v1/branding/logo/light": `{}`, "/v1/users": `{}`}}
	settings := NewTenantSettings(caller, time.Now, slog.New(slog.DiscardHandler))
	proxied := settings.ForgetOnChange(caller)
	s := domain.Session{TenantID: ids.NewV7()}
	read := func() {
		if _, err := settings.ReadTenantSettings(context.Background(), s); err != nil {
			t.Fatal(err)
		}
	}
	read()
	send := func(r domain.ProductRequest) {
		resp, err := proxied.CallProduct(context.Background(), s, r)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
	}
	send(domain.ProductRequest{Service: domain.ServiceKagi, Method: http.MethodPost, Path: "/v1/users", Operation: "kagi.createUser"})
	read()
	if len(caller.calls) != 3 {
		t.Fatalf("calls = %v, another write keeps the settings", caller.calls)
	}
	send(domain.ProductRequest{Service: domain.ServiceKagi, Method: http.MethodPut, Path: "/v1/branding/logo/light",
		Operation: "kagi.replaceBrandingLogo"})
	read()
	if len(caller.calls) != 6 {
		t.Fatalf("calls = %v, want the settings read again after the logo", caller.calls)
	}
}
