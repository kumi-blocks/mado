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

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type catalogCaller struct {
	calls int
	body  string
	err   error
}

func (c *catalogCaller) CallProduct(_ context.Context, _ domain.Session, r domain.ProductRequest) (*http.Response, error) {
	c.calls++
	if r.Service != domain.ServiceKagi || r.Path != "/v1/scopes" {
		return nil, errors.New("unexpected call " + r.Path)
	}
	if c.err != nil {
		return nil, c.err
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(c.body))}, nil
}

func TestTheStepUpMarksComeFromKagisCatalogAndAreKeptTenMinutes(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	caller := &catalogCaller{body: `{"modules":[{"module":"kagi","scopes":[{"name":"kagi:profiles:write","step_up":true},
		{"name":"kagi:profiles:read"},{"name":"kura:holds:write","money":true}]}]}`}
	marks := NewScopeMarks(caller, func() time.Time { return now }, slog.New(slog.DiscardHandler))
	s := domain.Session{Area: domain.AreaTenant}
	ctx := context.Background()
	if !marks.IsStepUp(ctx, s, "kagi:profiles:write") || !marks.IsStepUp(ctx, s, "kura:holds:write") || marks.IsStepUp(ctx, s, "kagi:profiles:read") {
		t.Fatal("money and step_up marks ask for the second factor, others do not")
	}
	if marks.IsStepUp(ctx, s, "") || caller.calls != 1 {
		t.Fatalf("calls = %d, want one read for the ten minutes", caller.calls)
	}
	now = now.Add(11 * time.Minute)
	caller.err = errors.New("down")
	if !marks.IsStepUp(ctx, s, "kagi:profiles:write") || caller.calls != 2 {
		t.Fatalf("a failed read keeps the marks it had: calls = %d", caller.calls)
	}
}
