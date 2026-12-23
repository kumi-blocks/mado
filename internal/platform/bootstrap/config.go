package bootstrap

import (
	"errors"
	"fmt"
	"net/url"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-store/go/postgres"

	"github.com/kumi-blocks/mado/internal/console/adapters/contract"
	"github.com/kumi-blocks/mado/internal/console/adapters/kagi"
	"github.com/kumi-blocks/mado/internal/console/domain"
)

type Config struct {
	Database postgres.Config
	Kagi     kagi.Config
	Contract contract.Config
	// PublicOrigin is the console's own origin, such as https://console.kumi.example.
	PublicOrigin string `env:"MADO_PUBLIC_ORIGIN,notEmpty"`
	// PlatformTenantID opens the platform area to its sessions; empty in BYOC.
	PlatformTenantID string        `env:"MADO_PLATFORM_TENANT_ID"`
	KagiURL          string        `env:"MADO_UPSTREAM_KAGI_URL"`
	KanriURL         string        `env:"MADO_UPSTREAM_KANRI_URL"`
	KuraURL          string        `env:"MADO_UPSTREAM_KURA_URL"`
	NagareURL        string        `env:"MADO_UPSTREAM_NAGARE_URL"`
	KirokuURL        string        `env:"MADO_UPSTREAM_KIROKU_URL"`
	MamoriURL        string        `env:"MADO_UPSTREAM_MAMORI_URL"`
	SweepEvery       time.Duration `env:"MADO_SWEEP_EVERY" envDefault:"5m"`
	// TrustedProxies are the CIDRs of the gateways in front of the console, past which X-Forwarded-For names the
	// browser; empty, the browser is the address of the connection (ADR 30, point 4).
	TrustedProxies []string `env:"MADO_TRUSTED_PROXIES" envSeparator:","`
	// SignInRatePerMinute is how many sign-in requests one browser address may send a minute; 0 turns it off. Kagi
	// keeps its own, finer limits (ADR 30, point 4).
	SignInRatePerMinute int `env:"MADO_SIGN_IN_RATE_PER_MINUTE" envDefault:"120"`
}

// readUpstreams is the origin of each installed product. A product without one is not installed (ADR 24, section 3).
func (c Config) readUpstreams() map[string]string {
	origins := map[string]string{}
	for service, origin := range map[string]string{domain.ServiceKagi: c.KagiURL, domain.ServiceKanri: c.KanriURL,
		domain.ServiceKura: c.KuraURL, domain.ServiceNagare: c.NagareURL, domain.ServiceKiroku: c.KirokuURL,
		domain.ServiceMamori: c.MamoriURL} {
		if origin != "" {
			origins[service] = origin
		}
	}
	return origins
}

func (c Config) readPlatformTenant() (ids.UUID, error) {
	if c.PlatformTenantID == "" {
		return ids.Nil, nil
	}
	id, err := ids.Parse(c.PlatformTenantID)
	if err != nil || id.IsNil() {
		return ids.Nil, fmt.Errorf("MADO_PLATFORM_TENANT_ID must be a UUID: %q", c.PlatformTenantID)
	}
	return id, nil
}

func (c Config) readTrustedProxies() (auth.TrustedProxies, error) {
	proxies, err := auth.ParseTrustedProxies(c.TrustedProxies)
	if err != nil {
		return auth.TrustedProxies{}, fmt.Errorf("MADO_TRUSTED_PROXIES: %w", err)
	}
	return proxies, nil
}

func (c Config) checkAPI() error {
	var problems []error
	u, err := url.Parse(c.PublicOrigin)
	if err != nil || !u.IsAbs() || u.Host == "" || (u.Path != "" && u.Path != "/") {
		problems = append(problems, fmt.Errorf("MADO_PUBLIC_ORIGIN must be scheme://host[:port]: %q", c.PublicOrigin))
	}
	if c.KagiURL == "" {
		problems = append(problems, errors.New("MADO_UPSTREAM_KAGI_URL is required: the organization screens are Kagi's"))
	}
	if c.Contract.Source == contract.SourceKanri && c.KanriURL == "" {
		problems = append(problems, errors.New("MADO_UPSTREAM_KANRI_URL is required with MADO_CONTRACT_SOURCE=kanri"))
	}
	if c.SweepEvery <= 0 {
		problems = append(problems, fmt.Errorf("MADO_SWEEP_EVERY is %v, want a positive duration", c.SweepEvery))
	}
	if c.SignInRatePerMinute < 0 {
		problems = append(problems, fmt.Errorf("MADO_SIGN_IN_RATE_PER_MINUTE is %d, want 0 or more", c.SignInRatePerMinute))
	}
	if _, err = c.readTrustedProxies(); err != nil {
		problems = append(problems, err)
	}
	problems = append(problems, c.Contract.Validate())
	return errors.Join(problems...)
}
