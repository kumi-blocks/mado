package proxy

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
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

type answeringCaller struct{ answer *http.Response }

func (c answeringCaller) CallProduct(context.Context, domain.Session, domain.ProductRequest) (*http.Response, error) {
	return c.answer, nil
}

// The license holds the hash of the bytes in the zip, so nothing may change on the way (ADR 39).
func TestAZipReachesTheBrowserByteForByte(t *testing.T) {
	catalog, err := domain.NewCatalog([]domain.Operation{{Service: "kanri", ID: "getOwnLicensePackage", Method: http.MethodGet,
		Path: "/kanri/v1/tenant/licenses/{license_id}/package"}})
	if err != nil {
		t.Fatal(err)
	}
	content := []byte("PK\x03\x04\x00\r\n\xff\xfe\n\x00")
	logger, now := slog.New(slog.DiscardHandler), time.Now()
	sessions := liveSession{session: domain.Session{Area: domain.AreaTenant, LastSeenAt: now, ExpiresAt: now.Add(time.Hour)}}
	guard := httpapi.NewGuard(sessions, auth.TrustedProxies{}, clock.System(), "https://console.kumi.test", logger)
	answer := &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(content)), Header: http.Header{
		"Content-Type": {"application/zip"}, "Content-Disposition": {`attachment; filename="license.zip"`}, "Cache-Control": {"no-store"}}}
	request := httptest.NewRequest(http.MethodGet, "/api/kanri/kanri/v1/tenant/licenses/0199/package", nil)
	request.AddCookie(&http.Cookie{Name: httpkit.SessionCookie, Value: "session"})
	recorder := httptest.NewRecorder()
	guard.Wrap(NewHandler(catalog, answeringCaller{answer: answer}, logger)).ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK || !bytes.Equal(recorder.Body.Bytes(), content) {
		t.Fatalf("answer = %d %q", recorder.Code, recorder.Body.Bytes())
	}
	for name, want := range map[string]string{"Content-Type": "application/zip", "Content-Disposition": `attachment; filename="license.zip"`,
		"Cache-Control": "no-store"} {
		if got := recorder.Header().Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}

func TestAStepUpTellsTheBrowserHowRecentTheSecondFactorMustBe(t *testing.T) {
	catalog, err := domain.NewCatalog([]domain.Operation{{Service: "kanri", ID: "listPlans", Method: http.MethodGet, Path: "/kanri/v1/plans"}})
	if err != nil {
		t.Fatal(err)
	}
	logger, now := slog.New(slog.DiscardHandler), time.Now()
	sessions := liveSession{session: domain.Session{Area: domain.AreaPlatform, LastSeenAt: now, ExpiresAt: now.Add(time.Hour)}}
	guard := httpapi.NewGuard(sessions, auth.TrustedProxies{}, clock.System(), "https://console.kumi.test", logger)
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

// The operation goes only to the kind of caller its contract names, whatever the token of the session holds (ADR 42).
func TestAnOperationOfAnotherCallerIsNotForwarded(t *testing.T) {
	build := func(id, path string, caller auth.Caller) domain.Operation {
		return domain.Operation{Service: "kagi", ID: id, Method: http.MethodGet, Path: path, Permission: "kagi:" + id + ":read", Callers: []auth.Caller{caller}}
	}
	catalog, err := domain.NewCatalog([]domain.Operation{build("person", "/v1/person", auth.CallerPerson), build("app", "/v1/app", auth.CallerApp),
		build("operator", "/v1/operator", auth.CallerOperator), build("service", "/v1/service", "service:kanri")})
	if err != nil {
		t.Fatal(err)
	}
	logger, now := slog.New(slog.DiscardHandler), time.Now()
	for area, taken := range map[domain.Area][]string{domain.AreaTenant: {"person"}, domain.AreaPlatform: {"person", "operator"}} {
		sessions := liveSession{session: domain.Session{Area: area, LastSeenAt: now, ExpiresAt: now.Add(time.Hour)}}
		guard := httpapi.NewGuard(sessions, auth.TrustedProxies{}, clock.System(), "https://console.kumi.test", logger)
		for _, name := range []string{"person", "app", "operator", "service"} {
			answer := &http.Response{StatusCode: http.StatusOK, Body: http.NoBody}
			request := httptest.NewRequest(http.MethodGet, "/api/kagi/v1/"+name, nil)
			request.AddCookie(&http.Cookie{Name: httpkit.SessionCookie, Value: "session"})
			recorder := httptest.NewRecorder()
			guard.Wrap(NewHandler(catalog, answeringCaller{answer: answer}, logger)).ServeHTTP(recorder, request)
			if forwarded := recorder.Code == http.StatusOK; forwarded != slices.Contains(taken, name) {
				t.Errorf("%s session on the operation of %s = %d", area, name, recorder.Code)
			}
		}
	}
}
