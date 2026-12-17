//go:build integration

package integration

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-testkit/go/authtest"
)

// scopesByResource is what Kagi grants a tenant admin per product.
var scopesByResource = map[string][]string{
	"urn:kumi:kagi":   {"kagi:users:read", "kagi:users:write", "kagi:apps:read", "kagi:apps:write"},
	"urn:kumi:kanri":  {"kanri:tenant:read", "kanri:tenants:read", "kanri:tenants:write", "kanri:tenants:lifecycle", "kanri:plans:read"},
	"urn:kumi:kura":   {"kura:ledgers:read", "kura:transactions:write"},
	"urn:kumi:nagare": {"nagare:subscriptions:read", "nagare:subscriptions:write"},
}

type grant struct {
	tenantID  ids.UUID
	subject   string
	nonce     string
	challenge string
	amr       []string
}

// fakeKagi is Kagi's OIDC as the console uses it: discovery, authorize, token with private_key_jwt and DPoP,
// refresh tokens of single use, revocation and the end-session endpoint.
type fakeKagi struct {
	t            *testing.T
	server       *httptest.Server
	idKey        *ecdsa.PrivateKey
	madoJWKS     string
	mu           sync.Mutex
	nextAMR      []string
	nextSub      string
	platform     ids.UUID
	codes        map[string]grant
	refreshes    map[string]grant
	revoked      []string
	refreshes200 map[string]int
	reused       int
	prompts      []string
}

func startFakeKagi(t *testing.T) *fakeKagi {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	k := &fakeKagi{t: t, idKey: key, nextAMR: []string{"pwd", "otp", "mfa"}, nextSub: "user-1", codes: map[string]grant{},
		refreshes: map[string]grant{}, refreshes200: map[string]int{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", k.serveDiscovery)
	mux.HandleFunc("GET /.well-known/jwks.json", k.serveJWKS)
	mux.HandleFunc("GET /login/oauth/authorize", k.authorize)
	mux.HandleFunc("POST /api/login/oauth/access_token", k.issueToken)
	mux.HandleFunc("POST /api/login/oauth/revoke", k.revoke)
	mux.Handle("/v1/", newFakeProduct(t, func() string { return k.server.URL }))
	k.server = httptest.NewServer(mux)
	t.Cleanup(k.server.Close)
	return k
}

func (k *fakeKagi) URL() string { return k.server.URL }

func (k *fakeKagi) setNextLogin(subject string, amr ...string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.nextSub, k.nextAMR = subject, amr
}

func (k *fakeKagi) serveDiscovery(w http.ResponseWriter, _ *http.Request) {
	u := k.server.URL
	writeJSON(w, http.StatusOK, map[string]string{"issuer": u, "authorization_endpoint": u + "/login/oauth/authorize",
		"token_endpoint": u + "/api/login/oauth/access_token", "jwks_uri": u + "/.well-known/jwks.json",
		"revocation_endpoint": u + "/api/login/oauth/revoke", "end_session_endpoint": u + "/api/logout"})
}

func (k *fakeKagi) serveJWKS(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &k.idKey.PublicKey, KeyID: "id-1", Algorithm: "ES256", Use: "sig"}}})
}

// authorize skips the login pages: it signs in the next person the test chose and goes back to the console.
func (k *fakeKagi) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	tenant, ok := strings.CutSuffix(q.Get("client_id"), ".console")
	tid, err := ids.Parse(tenant)
	if !ok || err != nil || q.Get("code_challenge_method") != "S256" || q.Get("response_type") != "code" {
		http.Error(w, "bad authorize", http.StatusBadRequest)
		return
	}
	k.mu.Lock()
	code := ids.NewV7().String()
	k.codes[code] = grant{tenantID: tid, subject: k.nextSub, nonce: q.Get("nonce"), challenge: q.Get("code_challenge"), amr: k.nextAMR}
	k.prompts = append(k.prompts, q.Get("prompt"))
	k.mu.Unlock()
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+url.Values{"code": {code}, "state": {q.Get("state")}}.Encode(), http.StatusFound)
}

func (k *fakeKagi) issueToken(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeOAuthError(w, "invalid_request")
		return
	}
	jkt, err := k.checkTokenProof(r)
	if err != nil {
		k.t.Errorf("token endpoint proof: %v", err)
		writeOAuthError(w, "invalid_dpop_proof")
		return
	}
	clientID, err := k.checkClientAssertion(r)
	if err != nil {
		k.t.Errorf("client assertion: %v", err)
		writeOAuthError(w, "invalid_client")
		return
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	switch r.Form.Get("grant_type") {
	case "authorization_code":
		g, ok := k.codes[r.Form.Get("code")]
		delete(k.codes, r.Form.Get("code"))
		sum := sha256.Sum256([]byte(r.Form.Get("code_verifier")))
		if !ok || base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge || clientID != g.tenantID.String()+".console" {
			writeOAuthError(w, "invalid_grant")
			return
		}
		refresh := ids.NewV7().String()
		k.refreshes[refresh] = g
		writeJSON(w, http.StatusOK, map[string]any{"access_token": k.signAccess(g, "", jkt), "token_type": "DPoP", "expires_in": 300,
			"refresh_token": refresh, "id_token": k.signIDToken(g, clientID), "scope": "openid profile"})
	case "refresh_token":
		old := r.Form.Get("refresh_token")
		g, ok := k.refreshes[old]
		if !ok {
			k.reused++
			writeOAuthError(w, "invalid_grant")
			return
		}
		delete(k.refreshes, old)
		refresh := ids.NewV7().String()
		k.refreshes[refresh] = g
		resource := r.Form.Get("resource")
		k.refreshes200[resource]++
		writeJSON(w, http.StatusOK, map[string]any{"access_token": k.signAccess(g, resource, jkt), "token_type": "DPoP",
			"expires_in": 300, "refresh_token": refresh})
	default:
		writeOAuthError(w, "unsupported_grant_type")
	}
}

// signAccess drops the money scopes of a login without mfa, as Kagi does (ADR 16, D4).
func (k *fakeKagi) signAccess(g grant, resource, jkt string) string {
	var scopes []string
	for _, s := range scopesByResource[resource] {
		if strings.HasPrefix(s, "kanri:tenants:") && g.tenantID != k.platform {
			continue
		}
		if auth.IsMoneyPermission(auth.Permission(s)) && !slices.Contains(g.amr, "mfa") {
			continue
		}
		scopes = append(scopes, s)
	}
	return authtest.Default().SignToken(authtest.Token{TenantID: g.tenantID, Subject: g.subject, Scopes: scopes,
		AuthMethods: g.amr, ProofKeyThumbprint: jkt, ExpiresAt: time.Now().Add(5 * time.Minute)})
}

func (k *fakeKagi) signIDToken(g grant, clientID string) string {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.ES256, Key: jose.JSONWebKey{Key: k.idKey, KeyID: "id-1"}}, nil)
	if err != nil {
		k.t.Fatal(err)
	}
	now := time.Now()
	raw, err := jwt.Signed(signer).Claims(map[string]any{"iss": k.server.URL, "sub": g.subject, "aud": clientID, "iat": now.Unix(),
		"exp": now.Add(time.Hour).Unix(), "nonce": g.nonce, "tid": g.tenantID.String(), "name": "Test Admin", "amr": g.amr}).Serialize()
	if err != nil {
		k.t.Fatal(err)
	}
	return raw
}

// checkTokenProof is RFC 9449 at the token endpoint: no ath, htu is the endpoint.
func (k *fakeKagi) checkTokenProof(r *http.Request) (string, error) {
	proof, err := jwt.ParseSigned(r.Header.Get("DPoP"), auth.ProofAlgorithms)
	if err != nil || len(proof.Headers) != 1 || proof.Headers[0].JSONWebKey == nil {
		return "", fmt.Errorf("malformed proof: %v", err)
	}
	var claims map[string]any
	if err = proof.Claims(proof.Headers[0].JSONWebKey.Key, &claims); err != nil {
		return "", err
	}
	if claims["htm"] != http.MethodPost || claims["htu"] != k.server.URL+r.URL.Path {
		return "", fmt.Errorf("proof claims %v", claims)
	}
	sum, err := proof.Headers[0].JSONWebKey.Thumbprint(crypto.SHA256)
	return base64.RawURLEncoding.EncodeToString(sum), err
}

// checkClientAssertion trusts the keys the console publishes at /bff/jwks, as the console app's jwks_uri.
func (k *fakeKagi) checkClientAssertion(r *http.Request) (string, error) {
	if r.Form.Get("client_assertion_type") != "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" {
		return "", fmt.Errorf("no client assertion")
	}
	assertion, err := jwt.ParseSigned(r.Form.Get("client_assertion"), []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		return "", err
	}
	resp, err := http.Get(k.madoJWKS)
	if err != nil {
		return "", err
	}
	defer func() { _ = resp.Body.Close() }()
	var set jose.JSONWebKeySet
	if err = json.NewDecoder(resp.Body).Decode(&set); err != nil {
		return "", err
	}
	found := set.Key(assertion.Headers[0].KeyID)
	if len(found) != 1 {
		return "", fmt.Errorf("unknown kid %q", assertion.Headers[0].KeyID)
	}
	var claims jwt.Claims
	if err = assertion.Claims(found[0].Key, &claims); err != nil {
		return "", err
	}
	clientID := r.Form.Get("client_id")
	err = claims.Validate(jwt.Expected{Issuer: clientID, Subject: clientID, AnyAudience: jwt.Audience{k.server.URL, k.server.URL + "/api/login/oauth/access_token"}, Time: time.Now()})
	return clientID, err
}

func (k *fakeKagi) revoke(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeOAuthError(w, "invalid_request")
		return
	}
	if _, err := k.checkClientAssertion(r); err != nil {
		writeOAuthError(w, "invalid_client")
		return
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	delete(k.refreshes, r.Form.Get("token"))
	k.revoked = append(k.revoked, r.Form.Get("token"))
	w.WriteHeader(http.StatusOK)
}

// revokeAll stands for disabling the person in Kagi: every refresh token stops working.
func (k *fakeKagi) revokeAll() {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.refreshes = map[string]grant{}
}

func (k *fakeKagi) countRefreshes(resource string) (int, int) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.refreshes200[resource], k.reused
}

func (k *fakeKagi) readPrompts() []string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return slices.Clone(k.prompts)
}

// newFakeProduct checks the token and the DPoP proof as a product does, asks for the second factor on money and
// echoes what it received.
func newFakeProduct(t *testing.T, origin func() string) http.Handler {
	var once sync.Once
	var proofs *auth.ProofVerifier
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		once.Do(func() {
			var err error
			if proofs, err = auth.NewProofVerifier(auth.ProofConfig{Origins: []string{origin()}}); err != nil {
				t.Error(err)
			}
		})
		claims, _, err := authtest.Default().NewVerifier().VerifyRequest(r, proofs)
		if err != nil || !strings.HasPrefix(r.Header.Get("Authorization"), "DPoP ") {
			w.Header().Set("WWW-Authenticate", `DPoP error="invalid_token"`)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": fmt.Sprint("invalid_token ", err)})
			return
		}
		if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/transactions") && !claims.HasMFA() {
			w.Header().Set("WWW-Authenticate", `DPoP error="insufficient_user_authentication"`)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "insufficient_user_authentication"})
			return
		}
		if r.URL.Path == "/kanri/v1/tenant" {
			writeJSON(w, http.StatusOK, map[string]any{"status": "active", "plan": map[string]any{"id": "growth", "version": 3},
				"products": contractedProducts(claims.TenantID)})
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/v1/scopes" {
			writeJSON(w, http.StatusOK, map[string]any{"profiles": []any{}, "modules": []any{map[string]any{"module": "kagi",
				"block": "kagi", "scopes": []any{map[string]any{"name": "kagi:users:read", "description": "Read people"}}}}})
			return
		}
		w.Header().Set("Set-Cookie", "product=leak")
		status := http.StatusOK
		if r.Method == http.MethodPost {
			status = http.StatusCreated
		}
		writeJSON(w, status, map[string]any{"path": r.URL.Path, "query": r.URL.RawQuery, "scopes": claims.Scopes,
			"idempotency_key": r.Header.Get("Idempotency-Key"), "cookie": r.Header.Get("Cookie"),
			"data": []any{}, "page": map[string]any{"has_more": false}})
	})
}

var (
	contractsMu sync.Mutex
	contracts   = map[ids.UUID][]string{}
)

func setContract(tenantID ids.UUID, products ...string) {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	contracts[tenantID] = products
}

func contractedProducts(tenantID ids.UUID) map[string]any {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	out := map[string]any{}
	for _, p := range contracts[tenantID] {
		out[p] = map[string]any{"usage_blocked": false}
	}
	return out
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	raw, err := json.Marshal(body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}

func writeOAuthError(w http.ResponseWriter, code string) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": code})
}
