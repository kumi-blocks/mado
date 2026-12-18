//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// e2eProducts stand in for Kura, Nagare and Kanri in the e2e: each checks the real Kagi's tokens for its own audience,
// as the product does, and keeps just enough state for the console's screens.
type e2eProducts struct {
	mu            sync.Mutex
	contracted    []string
	transactions  []map[string]any
	subscriptions []map[string]any
	kura          *httptest.Server
	nagare        *httptest.Server
	kanri         *httptest.Server
}

const (
	e2eLedgerID   = "0199cccc-0000-7000-8000-000000000001"
	e2eCashID     = "0199cccc-0000-7000-8000-000000000002"
	e2eCustomerID = "0199cccc-0000-7000-8000-000000000003"
)

func startE2EProducts(t *testing.T, kagiURL string, contracted []string) *e2eProducts {
	t.Helper()
	p := &e2eProducts{contracted: contracted, transactions: []map[string]any{}, subscriptions: []map[string]any{}}
	keys := auth.NewRemoteKeySet(kagiURL + "/.well-known/access-token-jwks")
	start := func(audience string, routes func(*http.ServeMux)) *httptest.Server {
		verifier, err := auth.NewVerifier(keys, kagiURL, audience, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		mux := http.NewServeMux()
		routes(mux)
		var server *httptest.Server
		var proofs *auth.ProofVerifier
		var once sync.Once
		server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			once.Do(func() {
				if proofs, err = auth.NewProofVerifier(auth.ProofConfig{Origins: []string{server.URL}}); err != nil {
					t.Error(err)
				}
			})
			claims, _, err := verifier.VerifyRequest(r, proofs)
			if err != nil {
				t.Logf("%s refused %s %s: %v", audience, r.Method, r.URL.Path, err)
				writeJSON(w, http.StatusUnauthorized, map[string]string{"code": "KUMI-0001", "title": err.Error()})
				return
			}
			mux.ServeHTTP(w, r.WithContext(withClaims(r.Context(), claims)))
		}))
		t.Cleanup(server.Close)
		return server
	}
	p.kura = start("kura", p.routeKura)
	p.nagare = start("nagare", p.routeNagare)
	p.kanri = start("kanri", p.routeKanri)
	return p
}

func (p *e2eProducts) routeKanri(mux *http.ServeMux) {
	mux.HandleFunc("GET /kanri/v1/tenant", func(w http.ResponseWriter, _ *http.Request) {
		products := map[string]any{}
		for _, name := range p.contracted {
			products[name] = map[string]any{"usage_blocked": false}
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "active", "plan": map[string]any{"id": "growth", "version": 1}, "products": products})
	})
}

func (p *e2eProducts) routeKura(mux *http.ServeMux) {
	created := "2026-12-01T10:00:00Z"
	ledger := map[string]any{"id": e2eLedgerID, "name": "Main", "timezone": "UTC", "created_at": created, "version": 1}
	account := func(id, name, alias, side string) map[string]any {
		return map[string]any{"id": id, "ledger_id": e2eLedgerID, "name": name, "alias": alias, "normal_side": side,
			"status": "active", "allow_overdraft": true, "created_at": created, "version": 1}
	}
	page := func(data any) map[string]any {
		return map[string]any{"data": data, "page": map[string]any{"has_more": false}}
	}
	mux.HandleFunc("GET /kura/v1/ledgers", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, page([]any{ledger}))
	})
	mux.HandleFunc("GET /kura/v1/ledgers/{id}", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, http.StatusOK, ledger) })
	mux.HandleFunc("GET /kura/v1/accounts", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, page([]any{account(e2eCashID, "Cash", "@cash", "debit"),
			account(e2eCustomerID, "Customer", "customer:1", "credit")}))
	})
	mux.HandleFunc("GET /kura/v1/assets", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, page([]any{map[string]any{"id": "0199cccc-0000-7000-8000-000000000009", "code": "BRL",
			"name": "Real", "scale": 2, "created_at": created, "version": 1}}))
	})
	mux.HandleFunc("GET /kura/v1/transactions", func(w http.ResponseWriter, _ *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		writeJSON(w, http.StatusOK, page(slices.Clone(p.transactions)))
	})
	mux.HandleFunc("GET /kura/v1/transactions/{id}", func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		for _, tx := range p.transactions {
			if tx["id"] == r.PathValue("id") {
				writeJSON(w, http.StatusOK, tx)
				return
			}
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"code": "KURA-0404", "title": "not found"})
	})
	mux.HandleFunc("POST /kura/v1/transactions", func(w http.ResponseWriter, r *http.Request) {
		claims := readClaims(r.Context())
		if (!claims.HasMFA() && !claims.IsMFAOptional()) || !slices.Contains(claims.Scopes, "kura:transactions:write") || r.Header.Get("Idempotency-Key") == "" {
			writeJSON(w, http.StatusForbidden, map[string]any{"code": "KURA-0403", "title": "refused", "scopes": claims.Scopes})
			return
		}
		var body struct {
			LedgerID    string           `json:"ledger_id"`
			Description string           `json:"description"`
			Legs        []map[string]any `json:"legs"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"code": "KURA-0400", "title": err.Error()})
			return
		}
		tx := map[string]any{"id": ids.NewV7().String(), "ledger_id": body.LedgerID, "type": "posting",
			"description": body.Description, "entries": body.Legs, "created_at": time.Now().UTC().Format(time.RFC3339), "version": 1,
			"idempotency_key": r.Header.Get("Idempotency-Key")}
		p.mu.Lock()
		p.transactions = append(p.transactions, tx)
		p.mu.Unlock()
		writeJSON(w, http.StatusCreated, tx)
	})
}

func (p *e2eProducts) routeNagare(mux *http.ServeMux) {
	mux.HandleFunc("GET /nagare/v1/event-types", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"data": []any{
			map[string]any{"type": "kura.transaction.posted", "description": "A transaction was posted"}}})
	})
	mux.HandleFunc("GET /nagare/v1/subscriptions", func(w http.ResponseWriter, _ *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"data": slices.Clone(p.subscriptions), "page": map[string]any{"has_more": false}})
	})
	mux.HandleFunc("POST /nagare/v1/subscriptions", func(w http.ResponseWriter, r *http.Request) {
		if !slices.Contains(readClaims(r.Context()).Scopes, "nagare:subscriptions:write") {
			writeJSON(w, http.StatusForbidden, map[string]string{"code": "NAGARE-0403", "title": "refused"})
			return
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"code": "NAGARE-0400", "title": err.Error()})
			return
		}
		now := time.Now().UTC().Format(time.RFC3339)
		sub := map[string]any{"id": ids.NewV7().String(), "url": body["url"], "event_types": body["event_types"],
			"status": "active", "created_at": now, "updated_at": now, "version": 1}
		p.mu.Lock()
		p.subscriptions = append(p.subscriptions, sub)
		p.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"secret": "whsec_e2e", "subscription": sub})
	})
}

func (p *e2eProducts) readTransactions() []map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.transactions)
}

func (p *e2eProducts) readSubscriptions() []map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.subscriptions)
}

type claimsKey struct{}

func withClaims(ctx context.Context, claims auth.Claims) context.Context {
	return context.WithValue(ctx, claimsKey{}, claims)
}

func readClaims(ctx context.Context) auth.Claims {
	claims, _ := ctx.Value(claimsKey{}).(auth.Claims)
	return claims
}
