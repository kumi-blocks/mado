package domain

import (
	"context"
)

// DefaultTimeZone is the tenant's until it picks another one in System (ADR 32, answers).
const DefaultTimeZone = "America/Sao_Paulo"

// TenantSettings is what the console shows every person of a tenant, whatever their scopes: the time zone of the
// dates and the customer's brand (ADR 32, answers). Kagi keeps them; the IP allowlist is Kagi's to apply, at the
// sign-in and at every renewal of a token.
type TenantSettings struct {
	TimeZone string
	Brand    Brand
}

// Brand holds the logos as paths of the console's proxy, empty when the tenant has none.
type Brand struct {
	DisplayName string
	LogoURL     string
	LogoDarkURL string
}

const (
	LogoLight = "light"
	LogoDark  = "dark"
)

// ReadTimeZone answers the tenant's time zone, or the default.
func (t TenantSettings) ReadTimeZone() string {
	if t.TimeZone == "" {
		return DefaultTimeZone
	}
	return t.TimeZone
}

// TenantSettingsSource is Kagi, read with the session's token and cached for a short while.
type TenantSettingsSource interface {
	ReadTenantSettings(ctx context.Context, s Session) (TenantSettings, error)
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
