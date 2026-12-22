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
	"net/netip"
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

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// scopesByResource is what Kagi grants a tenant admin per product.
var scopesByResource = map[string][]string{
	"urn:kumi:kagi": {"kagi:users:read", "kagi:users:write", "kagi:apps:read", "kagi:apps:write"},
	"urn:kumi:kanri": {"kanri:tenant:read", "kanri:tenants:read", "kanri:tenants:write", "kanri:tenants:lifecycle", "kanri:plans:read",
		"kanri:extensions:write", "kanri:licenses:read"},
	"urn:kumi:kura":   {"kura:ledgers:read", "kura:transactions:write"},
	"urn:kumi:nagare": {"nagare:subscriptions:read", "nagare:subscriptions:write"},
	"urn:kumi:kiroku": {"kiroku:audit:read"},
}

type grant struct {
	tenantID  ids.UUID
	subject   string
	nonce     string
	challenge string
	jkt       string
	amr       []string
}

// fakeKagi is Kagi as the console uses it: discovery, the sign-in API for the console client, the token endpoint
// with private_key_jwt and DPoP, refresh tokens of single use and revocation.
type fakeKagi struct {
	t            *testing.T
	server       *httptest.Server
	idKey        *ecdsa.PrivateKey
	madoJWKS     string
	mu           sync.Mutex
	platform     ids.UUID
	people       map[string]*fakePerson
	flows        map[string]*fakeFlow
	codes        map[string]grant
	refreshes    map[string]grant
	revoked      []string
	refreshes200 map[string]int
	reused       int
	clientIPs    []string
	// mfaOff are the tenants that turned the second factor off; allowlists, the console key of each tenant's IP
	// allowlist, checked at every renewal against the X-Forwarded-For the console sends.
	mfaOff     map[ids.UUID]bool
	allowlists map[ids.UUID][]netip.Prefix
	tokenIPs   []string
	// resets are the reset links Kagi sent, by token, to the email they reset.
	resets map[string]string
	// invitations are the open invitations, by the token of their link, to the email they invited.
	invitations map[string]string
}

func startFakeKagi(t *testing.T) *fakeKagi {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	k := &fakeKagi{t: t, idKey: key, people: map[string]*fakePerson{}, flows: map[string]*fakeFlow{}, codes: map[string]grant{}, resets: map[string]string{},
		invitations: map[string]string{},
		refreshes:   map[string]grant{}, refreshes200: map[string]int{}, mfaOff: map[ids.UUID]bool{},
		allowlists: map[ids.UUID][]netip.Prefix{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", k.serveDiscovery)
	mux.HandleFunc("GET /.well-known/jwks.json", k.serveJWKS)
	k.mountSignIn(mux)
	mux.HandleFunc("POST /api/login/oauth/access_token", k.issueToken)
	mux.HandleFunc("POST /api/login/oauth/revoke", k.revoke)
	mux.Handle("/v1/", newFakeProduct(t, func() string { return k.server.URL }))
	k.server = httptest.NewServer(mux)
	t.Cleanup(k.server.Close)
	return k
}

func (k *fakeKagi) URL() string { return k.server.URL }

func (k *fakeKagi) serveDiscovery(w http.ResponseWriter, _ *http.Request) {
	u := k.server.URL
	writeJSON(w, http.StatusOK, map[string]string{"issuer": u, "token_endpoint": u + "/api/login/oauth/access_token",
		"jwks_uri": u + "/.well-known/jwks.json", "revocation_endpoint": u + "/api/login/oauth/revoke"})
}

func (k *fakeKagi) serveJWKS(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &k.idKey.PublicKey, KeyID: "id-1", Algorithm: "ES256", Use: "sig"}}})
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
		if jkt != g.jkt {
			writeOAuthError(w, "invalid_dpop_proof")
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
		if !k.admitsAddress(g.tenantID, r.Header.Get("X-Forwarded-For")) {
			writeOAuthError(w, "unauthorized_client")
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

func (k *fakeKagi) setAllowlist(tenant ids.UUID, cidrs ...string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	for _, cidr := range cidrs {
		k.allowlists[tenant] = append(k.allowlists[tenant], netip.MustParsePrefix(cidr))
	}
}

// admitsAddress is Kagi's check of the tenant's IP allowlist on a renewal; the caller holds k.mu.
func (k *fakeKagi) admitsAddress(tenant ids.UUID, address string) bool {
	list := k.allowlists[tenant]
	if len(list) == 0 {
		return true
	}
	addr, err := netip.ParseAddr(address)
	return err == nil && slices.ContainsFunc(list, func(p netip.Prefix) bool { return p.Contains(addr.Unmap()) })
}

func (k *fakeKagi) turnMFAOff(tenant ids.UUID) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.mfaOff[tenant] = true
}

// signAccess drops the money scopes of a login without mfa unless the tenant turned the second factor off, and then
// signs that policy into the token, as Kagi does (ADR 16, D4; ADR 32).
func (k *fakeKagi) signAccess(g grant, resource, jkt string) string {
	optional := k.mfaOff[g.tenantID]
	var scopes []string
	for _, s := range scopesByResource[resource] {
		if (strings.HasPrefix(s, "kanri:tenants:") || strings.HasPrefix(s, "kanri:licenses:")) && g.tenantID != k.platform {
			continue
		}
		if auth.IsMoneyPermission(auth.Permission(s)) && !slices.Contains(g.amr, "mfa") && !optional {
			continue
		}
		scopes = append(scopes, s)
	}
	policy := auth.MFARequired
	if optional {
		policy = auth.MFAOptional
	}
	return authtest.Default().SignToken(authtest.Token{TenantID: g.tenantID, Subject: g.subject, Scopes: scopes,
		AuthMethods: g.amr, MFAPolicy: policy, ProofKeyThumbprint: jkt, ExpiresAt: time.Now().Add(5 * time.Minute)})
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
	clientID := r.Form.Get("client_id")
	var claims signInClaims
	if err := k.verifyAssertion(r.Form.Get("client_assertion"), &claims); err != nil {
		return "", err
	}
	k.mu.Lock()
	k.tokenIPs = append(k.tokenIPs, r.Header.Get("X-Forwarded-For"))
	k.mu.Unlock()
	err := claims.Validate(jwt.Expected{Issuer: clientID, Subject: clientID, AnyAudience: jwt.Audience{k.server.URL, k.server.URL + "/api/login/oauth/access_token"}, Time: time.Now()})
	return clientID, err
}

func (k *fakeKagi) verifyAssertion(raw string, claims any) error {
	assertion, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		return err
	}
	resp, err := http.Get(k.madoJWKS)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	var set jose.JSONWebKeySet
	if err = json.NewDecoder(resp.Body).Decode(&set); err != nil {
		return err
	}
	found := set.Key(assertion.Headers[0].KeyID)
	if len(found) != 1 {
		return fmt.Errorf("unknown kid %q", assertion.Headers[0].KeyID)
	}
	return assertion.Claims(found[0].Key, claims)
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

// findChallenge answers the step-up a product asks for: any second factor for money, unless the tenant turned it off,
// and a recent one for a contract or a suspension, in every tenant (ADR 40).
func findChallenge(r *http.Request, claims auth.Claims) string {
	switch {
	case claims.HasMFA():
		return ""
	case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/transactions") && !claims.IsMFAOptional():
		return `DPoP error="insufficient_user_authentication"`
	case r.Method == http.MethodPut && strings.HasSuffix(r.URL.Path, "/contract"), strings.HasSuffix(r.URL.Path, "/suspend"):
		return `DPoP error="insufficient_user_authentication", algs="ES256", max_age=600`
	default:
		return ""
	}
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
		if challenge := findChallenge(r, claims); challenge != "" {
			w.Header().Set("WWW-Authenticate", challenge)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "insufficient_user_authentication"})
			return
		}
		if r.URL.Path == "/kanri/v1/tenant" {
			writeJSON(w, http.StatusOK, buildOwnTenant(claims.TenantID))
			return
		}
		if r.Method == http.MethodGet && (r.URL.Path == "/v1/system-settings" || r.URL.Path == "/v1/branding") {
			writeJSON(w, http.StatusOK, readTenantLook(claims.TenantID, r.URL.Path))
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/v1/scopes" {
			writeJSON(w, http.StatusOK, map[string]any{"profiles": []any{}, "modules": []any{map[string]any{"module": "kagi",
				"block": "kagi", "scopes": []any{map[string]any{"name": "kagi:users:read", "description": "Read people",
					"label": map[string]any{"en": "Team", "pt": "Equipe"}}}}}})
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

var tenantLooks = map[ids.UUID]map[string]map[string]any{}

// setTenantLook is what Kagi answers the tenant's tokens at GET /v1/system-settings and GET /v1/branding.
func setTenantLook(tenantID ids.UUID, path string, body map[string]any) {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	if tenantLooks[tenantID] == nil {
		tenantLooks[tenantID] = map[string]map[string]any{}
	}
	tenantLooks[tenantID][path] = body
}

func readTenantLook(tenantID ids.UUID, path string) map[string]any {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	if body, ok := tenantLooks[tenantID][path]; ok {
		return body
	}
	if path == "/v1/system-settings" {
		return map[string]any{"time_zone": "America/Sao_Paulo"}
	}
	return map[string]any{}
}

// setContract contracts the products and turns on the extensions named; the other extensions are off.
func setContract(tenantID ids.UUID, services ...string) {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	contracts[tenantID] = services
}

func buildOwnTenant(tenantID ids.UUID) map[string]any {
	contractsMu.Lock()
	defer contractsMu.Unlock()
	products, extensions := map[string]any{}, map[string]any{}
	for _, name := range []string{domain.ServiceKiroku, domain.ServiceNagare} {
		on := slices.Contains(contracts[tenantID], name)
		extensions[name] = map[string]any{"name": name, "enabled": on, "desired": on, "always_on": false, "resource_limits": map[string]any{}}
	}
	for _, name := range contracts[tenantID] {
		if !domain.IsExtension(name) {
			products[name] = map[string]any{"usage_blocked": false}
		}
	}
	return map[string]any{"name": "Acme", "kind": "saas", "status": "active", "plan": map[string]any{"id": "growth", "version": 3},
		"products": products, "extensions": extensions}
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

func (k *fakeKagi) readTokenIPs() []string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return slices.Clone(k.tokenIPs)
}
