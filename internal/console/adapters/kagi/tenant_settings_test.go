package kagi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

func TestTheTenantSettingsAreReadAsTheConsoleClient(t *testing.T) {
	tenant := ids.NewV7()
	client, calls := startSignInAPI(t, func(string) (int, any) {
		return http.StatusOK, map[string]any{
			"ip_allowlist": map[string]any{"console": []map[string]string{{"cidr": "198.51.100.0/24", "label": "office"}},
				"api": []map[string]string{{"cidr": "203.0.113.0/24"}}},
			"time_zone": "UTC",
			"brand":     map[string]string{"display_name": "Acme", "logo_url": "https://acme.test/logo.svg"},
		}
	})
	settings, err := client.ReadTenantSettings(context.Background(), tenant)
	if err != nil {
		t.Fatal(err)
	}
	if (*calls)[0].path != fmt.Sprintf(pathTenantSettings, tenant) || (*calls)[0].claims["sub"] != "console" {
		t.Fatalf("call = %+v", (*calls)[0])
	}
	if !settings.AllowsAddress("198.51.100.4") || settings.AllowsAddress("203.0.113.4") {
		t.Fatalf("only the console key of the list applies to the console: %+v", settings.ConsoleAllowlist)
	}
	if settings.ReadTimeZone() != "UTC" || settings.Brand.DisplayName != "Acme" {
		t.Fatalf("settings = %+v", settings)
	}
}

func TestAKagiWithoutTheSettingsAppliesNone(t *testing.T) {
	client, _ := startSignInAPI(t, func(string) (int, any) { return http.StatusNotFound, map[string]any{"code": "KUMI-0005"} })
	settings, err := client.ReadTenantSettings(context.Background(), ids.NewV7())
	if err != nil || len(settings.ConsoleAllowlist) != 0 || settings.ReadTimeZone() != domain.DefaultTimeZone {
		t.Fatalf("settings = %+v, %v", settings, err)
	}
}

func TestAListThatCannotBeReadWholeIsRefused(t *testing.T) {
	client, _ := startSignInAPI(t, func(string) (int, any) {
		return http.StatusOK, map[string]any{"ip_allowlist": map[string]any{"console": []map[string]string{{"cidr": "office"}}}}
	})
	if _, err := client.ReadTenantSettings(context.Background(), ids.NewV7()); !errs.HasCode(err, domain.ErrProductUnavailable) {
		t.Fatalf("err = %v", err)
	}
}

type scriptedSettings struct {
	calls int
	err   error
}

func (s *scriptedSettings) ReadTenantSettings(context.Context, ids.UUID) (domain.TenantSettings, error) {
	s.calls++
	return domain.TenantSettings{TimeZone: fmt.Sprint(s.calls)}, s.err
}

func TestTheSettingsStayAMinuteAndSurviveKagiForFive(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	source := &scriptedSettings{}
	cached := NewCachedTenantSettings(source, func() time.Time { return now }, slog.New(slog.DiscardHandler))
	tenant := ids.NewV7()
	read := func() (string, error) {
		s, err := cached.ReadTenantSettings(context.Background(), tenant)
		return s.TimeZone, err
	}
	if tz, _ := read(); tz != "1" {
		t.Fatalf("first read = %s", tz)
	}
	now = now.Add(30 * time.Second)
	if tz, _ := read(); tz != "1" || source.calls != 1 {
		t.Fatalf("within the minute the cache answers: %s, %d calls", tz, source.calls)
	}
	now = now.Add(time.Minute)
	source.err = errors.New("down")
	if tz, err := read(); err != nil || tz != "1" {
		t.Fatalf("Kagi down keeps the last settings: %s, %v", tz, err)
	}
	now = now.Add(5 * time.Minute)
	if _, err := read(); err == nil {
		t.Fatal("past five minutes the console stops instead of dropping the list")
	}
}
