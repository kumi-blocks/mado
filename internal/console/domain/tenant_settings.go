package domain

import (
	"context"
	"net/netip"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// DefaultTimeZone is the tenant's until it picks another one in System (ADR 32, answers).
const DefaultTimeZone = "America/Sao_Paulo"

// TenantSettings is what the console applies to every person of a tenant, whatever their scopes: the addresses the
// console may be used from, the time zone the screens show dates in and the customer's brand (ADR 32, point 5 and
// answers). Kagi keeps them; the console reads them as the platform's console client.
type TenantSettings struct {
	// ConsoleAllowlist is the console key of the tenant's IP allowlist; empty, any address may use the console.
	ConsoleAllowlist []netip.Prefix
	TimeZone         string
	Brand            Brand
}

type Brand struct {
	DisplayName string
	LogoURL     string
	LogoDarkURL string
}

// AllowsAddress says whether a browser at address may use the console. An address that cannot be read is refused
// when there is a list.
func (t TenantSettings) AllowsAddress(address string) bool {
	if len(t.ConsoleAllowlist) == 0 {
		return true
	}
	addr, err := netip.ParseAddr(address)
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	for _, prefix := range t.ConsoleAllowlist {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// ReadTimeZone answers the tenant's time zone, or the default.
func (t TenantSettings) ReadTimeZone() string {
	if t.TimeZone == "" {
		return DefaultTimeZone
	}
	return t.TimeZone
}

// TenantSettingsSource is Kagi, cached for a short while: the list is applied to every call of a session.
type TenantSettingsSource interface {
	ReadTenantSettings(ctx context.Context, tenantID ids.UUID) (TenantSettings, error)
}

type clientKey struct{}

// WithClient keeps the browser behind a request, so Kagi checks its own list against it on every renewal of a token.
func WithClient(ctx context.Context, client SignInClient) context.Context {
	return context.WithValue(ctx, clientKey{}, client)
}

func ReadClient(ctx context.Context) SignInClient {
	c, _ := ctx.Value(clientKey{}).(SignInClient)
	return c
}
