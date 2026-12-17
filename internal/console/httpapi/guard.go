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

// Guard admits a request with a live session, and a write only from the console's own origin with the CSRF token
// of the session (ADR 24).
type Guard struct {
	sessions domain.SessionStore
	clock    clock.Clock
	origin   string
	logger   *slog.Logger
}

func NewGuard(sessions domain.SessionStore, c clock.Clock, origin string, logger *slog.Logger) *Guard {
	return &Guard{sessions: sessions, clock: c, origin: origin, logger: logger}
}

func (g *Guard) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s, err := g.admit(r)
		if err != nil {
			httpkit.WriteError(w, r, g.logger, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), sessionKey{}, s)))
	})
}

func (g *Guard) admit(r *http.Request) (domain.Session, error) {
	s, err := g.readSession(r)
	if err != nil {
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
