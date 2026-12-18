package command

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	scopeCatalogPath    = "/v1/scopes"
	scopeMarksFreshFor  = 10 * time.Minute
	scopeMarksRetry     = time.Minute
	maxScopeCatalogSize = 1 << 20
)

// scopeCatalog is the part of Kagi's GET /v1/scopes the console reads: the marks of each scope (ADR 32, 2.1).
type scopeCatalog struct {
	Modules []struct {
		Scopes []struct {
			Name   string `json:"name"`
			Money  bool   `json:"money"`
			StepUp bool   `json:"step_up"`
		} `json:"scopes"`
	} `json:"modules"`
}

// ScopeMarks answers which scopes ask for the second factor before the console sends them, from Kagi's catalog at
// runtime: the catalog is the same for every tenant but for the platform-only scopes, so one copy serves all, and
// what a platform session reads is added to it. Read with the session's own token, as any token of a tenant may.
type ScopeMarks struct {
	caller domain.ProductCaller
	now    func() time.Time
	logger *slog.Logger

	mu     sync.Mutex
	stepUp map[string]bool
	readAt map[domain.Area]time.Time
}

func NewScopeMarks(caller domain.ProductCaller, now func() time.Time, logger *slog.Logger) *ScopeMarks {
	return &ScopeMarks{caller: caller, now: now, logger: logger, stepUp: map[string]bool{}, readAt: map[domain.Area]time.Time{}}
}

// IsStepUp says whether Kagi marks the scope money or step_up. When Kagi's catalog cannot be read, the marks of the
// contracts the console carries still apply, so it answers false and logs.
func (m *ScopeMarks) IsStepUp(ctx context.Context, s domain.Session, scope string) bool {
	if scope == "" {
		return false
	}
	m.mu.Lock()
	fresh := m.now().Sub(m.readAt[s.Area]) < scopeMarksFreshFor
	m.mu.Unlock()
	if !fresh {
		if err := m.refresh(ctx, s); err != nil {
			m.mu.Lock()
			m.readAt[s.Area] = m.now().Add(scopeMarksRetry - scopeMarksFreshFor)
			m.mu.Unlock()
			m.logger.WarnContext(ctx, "read the step-up marks of Kagi's catalog; the contracts' marks apply", "error", err)
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.stepUp[scope]
}

func (m *ScopeMarks) refresh(ctx context.Context, s domain.Session) error {
	resp, err := m.caller.CallProduct(ctx, s, domain.ProductRequest{Service: domain.ServiceKagi, Method: http.MethodGet,
		Path: scopeCatalogPath, Header: http.Header{"Accept": {"application/json"}}, Operation: "kagi.getScopeCatalog"})
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("kagi answered %d to %s", resp.StatusCode, scopeCatalogPath)
	}
	var catalog scopeCatalog
	if err = json.NewDecoder(io.LimitReader(resp.Body, maxScopeCatalogSize)).Decode(&catalog); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, module := range catalog.Modules {
		for _, scope := range module.Scopes {
			m.stepUp[scope.Name] = scope.Money || scope.StepUp
		}
	}
	m.readAt[s.Area] = m.now()
	return nil
}
