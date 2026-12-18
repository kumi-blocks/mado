package httpapi

import (
	"context"
	"crypto/subtle"
	"log/slog"
	"net/http"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

const CSRFHeader = "X-Mado-CSRF"

type sessionKey struct{}

// Guard admits a request with a live session, from an address the tenant's IP allowlist admits, and a write only
// from the console's own origin with the CSRF token of the session (ADR 24; ADR 32, point 5).
type Guard struct {
	sessions domain.SessionStore
	settings domain.TenantSettingsSource
	proxies  httpkit.TrustedProxies
	clock    clock.Clock
	origin   string
	logger   *slog.Logger
}

func NewGuard(sessions domain.SessionStore, settings domain.TenantSettingsSource, proxies httpkit.TrustedProxies, c clock.Clock,
	origin string, logger *slog.Logger) *Guard {
	return &Guard{sessions: sessions, settings: settings, proxies: proxies, clock: c, origin: origin, logger: logger}
}

func (g *Guard) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		client := domain.SignInClient{IP: g.proxies.ReadClientIP(r), UserAgent: r.UserAgent()}
		s, err := g.admit(r, client)
		if err != nil {
			httpkit.WriteError(w, r, g.logger, err)
			return
		}
		ctx := domain.WithClient(context.WithValue(r.Context(), sessionKey{}, s), client)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (g *Guard) admit(r *http.Request, client domain.SignInClient) (domain.Session, error) {
	s, err := g.readSession(r)
	if err != nil {
		return s, err
	}
	if err = g.checkAddress(r, s, client); err != nil {
		return s, err
	}
	if isSafe(r.Method) {
		return s, nil
	}
	if r.Header.Get("Origin") != g.origin {
		return s, errs.New(domain.ErrCSRFRejected, "the request does not come from the console")
	}
	token := r.Header.Get(CSRFHeader)
	if token == "" || subtle.ConstantTimeCompare([]byte(token), []byte(s.CSRFToken)) != 1 {
		return s, errs.New(domain.ErrCSRFRejected, "the CSRF token is missing or wrong")
	}
	return s, nil
}

func (g *Guard) checkAddress(r *http.Request, s domain.Session, client domain.SignInClient) error {
	settings, err := g.settings.ReadTenantSettings(r.Context(), s.TenantID)
	if err != nil {
		return err
	}
	if !settings.AllowsAddress(client.IP) {
		return errs.New(domain.ErrAddressNotAllowed, "the tenant's IP allowlist does not admit "+client.IP)
	}
	return nil
}

// readSession answers the live session of the cookie. An expired one is deleted on sight.
func (g *Guard) readSession(r *http.Request) (domain.Session, error) {
	cookie, err := r.Cookie(httpkit.SessionCookie)
	if err != nil || cookie.Value == "" {
		return domain.Session{}, errs.New(domain.ErrSessionRequired, "")
	}
	s, err := g.sessions.GetSession(r.Context(), domain.HashSecret(cookie.Value))
	if err != nil {
		return domain.Session{}, err
	}
	now := g.clock.Now()
	if !s.IsLive(now) {
		if err = g.sessions.DeleteSession(r.Context(), s.IDHash); err != nil {
			g.logger.WarnContext(r.Context(), "delete an expired session", "error", err)
		}
		return domain.Session{}, errs.New(domain.ErrSessionRequired, "the session expired")
	}
	if s.NeedsTouch(now) {
		if err = g.sessions.TouchSession(r.Context(), s.IDHash, now); err != nil {
			return domain.Session{}, err
		}
		s.LastSeenAt = now
	}
	return s, nil
}

// ReadOptionalSession answers the session of the cookie when there is a live one, without the CSRF checks.
func (g *Guard) ReadOptionalSession(r *http.Request) (domain.Session, bool) {
	s, err := g.readSession(r)
	return s, err == nil
}

func isSafe(method string) bool {
	return method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions
}

func ReadSession(ctx context.Context) (domain.Session, bool) {
	s, ok := ctx.Value(sessionKey{}).(domain.Session)
	return s, ok
}

type (
	signInFlowKey   struct{}
	signInClientKey struct{}
)

// SignInGuard admits the steps of a sign-in before any session exists: only from the console's own origin, with the
// login cookie of a live flow and the CSRF token GET /bff/sign-in answered (ADR 30, point 4).
type SignInGuard struct {
	flows   domain.SignInFlowStore
	clock   clock.Clock
	origin  string
	proxies httpkit.TrustedProxies
	limiter *httpkit.AddressLimiter
	logger  *slog.Logger
}

// NewSignInGuard puts a coarse limit per browser address in front of every step, so a burst never reaches Kagi.
func NewSignInGuard(flows domain.SignInFlowStore, c clock.Clock, origin string, proxies httpkit.TrustedProxies,
	limiter *httpkit.AddressLimiter, logger *slog.Logger) *SignInGuard {
	return &SignInGuard{flows: flows, clock: c, origin: origin, proxies: proxies, limiter: limiter, logger: logger}
}

func (g *SignInGuard) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		client := domain.SignInClient{IP: g.proxies.ReadClientIP(r), UserAgent: r.UserAgent()}
		if !g.limiter.Allow(client.IP) {
			httpkit.WriteError(w, r, g.logger, errs.New(domain.ErrSignInLocked, "too many sign-in requests from this address"))
			return
		}
		ctx := domain.WithClient(context.WithValue(r.Context(), signInClientKey{}, client), client)
		if !isSafe(r.Method) {
			flow, err := g.admit(r)
			if err != nil {
				httpkit.WriteError(w, r, g.logger, err)
				return
			}
			ctx = context.WithValue(ctx, signInFlowKey{}, flow)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (g *SignInGuard) admit(r *http.Request) (domain.SignInFlow, error) {
	if r.Header.Get("Origin") != g.origin {
		return domain.SignInFlow{}, errs.New(domain.ErrCSRFRejected, "the request does not come from the console")
	}
	cookie, err := r.Cookie(httpkit.SignInCookie)
	if err != nil || cookie.Value == "" {
		return domain.SignInFlow{}, errs.New(domain.ErrSignInExpired, "")
	}
	flow, ok, err := g.flows.GetSignInFlow(r.Context(), domain.HashSecret(cookie.Value))
	if err != nil {
		return domain.SignInFlow{}, err
	}
	if !ok || flow.IsExpired(g.clock.Now()) {
		return domain.SignInFlow{}, errs.New(domain.ErrSignInExpired, "")
	}
	token := r.Header.Get(CSRFHeader)
	if token == "" || subtle.ConstantTimeCompare([]byte(token), []byte(flow.CSRFToken)) != 1 {
		return domain.SignInFlow{}, errs.New(domain.ErrCSRFRejected, "the CSRF token is missing or wrong")
	}
	return flow, nil
}

func ReadSignInFlow(ctx context.Context) (domain.SignInFlow, bool) {
	f, ok := ctx.Value(signInFlowKey{}).(domain.SignInFlow)
	return f, ok
}

func ReadSignInClient(ctx context.Context) domain.SignInClient {
	c, _ := ctx.Value(signInClientKey{}).(domain.SignInClient)
	return c
}
