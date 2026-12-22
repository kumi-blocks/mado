package proxy

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/console/httpapi"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

type liveSession struct {
	domain.SessionStore
	session domain.Session
}

func (s liveSession) GetSession(context.Context, []byte) (domain.Session, error) {
	return s.session, nil
}

type refusingCaller struct{ err error }

func (c refusingCaller) CallProduct(context.Context, domain.Session, domain.ProductRequest) (*http.Response, error) {
	return nil, c.err
}

func TestAStepUpTellsTheBrowserHowRecentTheSecondFactorMustBe(t *testing.T) {
	catalog, err := domain.NewCatalog([]domain.Operation{{Service: "kanri", ID: "listPlans", Method: http.MethodGet, Path: "/kanri/v1/plans"}})
	if err != nil {
		t.Fatal(err)
	}
	logger, now := slog.New(slog.DiscardHandler), time.Now()
	sessions := liveSession{session: domain.Session{Area: domain.AreaPlatform, LastSeenAt: now, ExpiresAt: now.Add(time.Hour)}}
	guard := httpapi.NewGuard(sessions, httpkit.TrustedProxies{}, clock.System(), "https://console.kumi.test", logger)
	for name, c := range map[string]struct {
		err  error
		want string
	}{
		"recent": {errs.Wrap(domain.ErrStepUpRequired, &domain.RecentMFA{MaxAge: 10 * time.Minute}, ""),
			`Session error="insufficient_user_authentication", max_age=600`},
		"any": {errs.New(domain.ErrStepUpRequired, ""), ""},
	} {
		request := httptest.NewRequest(http.MethodGet, "/api/kanri/kanri/v1/plans", nil)
		request.AddCookie(&http.Cookie{Name: httpkit.SessionCookie, Value: "session"})
		answer := httptest.NewRecorder()
		guard.Wrap(NewHandler(catalog, refusingCaller{err: c.err}, logger)).ServeHTTP(answer, request)
		if answer.Code != http.StatusUnauthorized || !strings.Contains(answer.Body.String(), "MADO-0001") ||
			answer.Header().Get("WWW-Authenticate") != c.want {
			t.Errorf("%s: %d %q %s", name, answer.Code, answer.Header().Get("WWW-Authenticate"), answer.Body)
		}
	}
}
