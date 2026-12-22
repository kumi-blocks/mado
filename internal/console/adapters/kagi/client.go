// Package kagi is the console's client of Kagi: its sign-in API as the platform's console client, and its OIDC token
// endpoint as the console app of each tenant (<tid>.console), both authenticated with private_key_jwt by a key of the
// Mado ring; the code of a sign-in is exchanged with PKCE and a DPoP proof (ADR 24 and 30).
package kagi

import (
	"cmp"
	"context"
	"crypto/ecdsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys"
	"github.com/kumi-blocks/libs/kumi-runtime/go/app"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	consoleAppID      = "console"
	assertionType     = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
	assertionLifetime = time.Minute
	requestTimeout    = 10 * time.Second
	maxResponseBytes  = 1 << 20
	errorInvalidGrant = "invalid_grant"
	// errorUnauthorizedClient is Kagi's answer to a renewal from an address the tenant's IP allowlist leaves out.
	errorUnauthorizedClient = "unauthorized_client"
	discoveryPath           = "/.well-known/openid-configuration"
	signingAlgorithmES      = "ES256"
	clientKeysCacheTime     = time.Minute
)

var idTokenAlgorithms = []jose.SignatureAlgorithm{jose.ES256, jose.RS256, jose.RS512, jose.PS256}

type Config struct {
	Issuer     string `env:"MADO_KAGI_ISSUER,notEmpty"`
	ClientRing string `env:"MADO_CLIENT_SIGNING_RING" envDefault:"mado-client"`
}

type Client struct {
	issuer      string
	redirectURI string
	ring        string
	signer      keys.Signer
	http        *http.Client
	clock       clock.Clock

	mu        sync.Mutex
	discovery *discovery
	keySet    *auth.RemoteKeySet
	versions  []keys.SigningKeyVersion
	readAt    time.Time
}

type discovery struct {
	Issuer             string `json:"issuer"`
	TokenEndpoint      string `json:"token_endpoint"`
	JWKSURI            string `json:"jwks_uri"`
	RevocationEndpoint string `json:"revocation_endpoint"`
}

var _ domain.IdentityProvider = (*Client)(nil)

// NewClient builds the client; publicOrigin is the console's own origin, whose /bff/callback is the fixed
// redirect_uri of the console app the codes of Kagi's sign-in API are issued for (ADR 30, point 5). upstreamURL is
// where the console reaches Kagi inside the installation: a request to the issuer's origin goes there instead, with
// the issuer's Host, so the URLs Kagi advertises, signs and checks (iss, aud, the DPoP htu) stay the public ones.
func NewClient(cfg Config, publicOrigin, upstreamURL string, signer keys.Signer, c clock.Clock) *Client {
	origin := strings.TrimSuffix(publicOrigin, "/")
	issuer := strings.TrimSuffix(cfg.Issuer, "/")
	return &Client{issuer: issuer, redirectURI: origin + "/bff/callback", ring: cfg.ClientRing, signer: signer,
		http: &http.Client{Timeout: requestTimeout, Transport: newUpstreamTransport(issuer, upstreamURL)}, clock: c}
}

// upstreamTransport sends the requests addressed to the issuer's origin to Kagi's upstream origin.
type upstreamTransport struct {
	issuer   *url.URL
	upstream *url.URL
	base     http.RoundTripper
}

func newUpstreamTransport(issuer, upstreamURL string) http.RoundTripper {
	from, errFrom := url.Parse(issuer)
	to, errTo := url.Parse(upstreamURL)
	if upstreamURL == "" || errFrom != nil || errTo != nil || to.Host == "" || (from.Scheme == to.Scheme && from.Host == to.Host) {
		return app.NewTracedTransport(http.DefaultTransport)
	}
	return &upstreamTransport{issuer: from, upstream: to, base: app.NewTracedTransport(http.DefaultTransport)}
}

func (t *upstreamTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.Scheme != t.issuer.Scheme || req.URL.Host != t.issuer.Host {
		return t.base.RoundTrip(req)
	}
	routed := req.Clone(req.Context())
	routed.URL.Scheme, routed.URL.Host = t.upstream.Scheme, t.upstream.Host
	routed.Host = req.URL.Host
	return t.base.RoundTrip(routed)
}

// EnsureClientKey creates the signing ring of the console on its first start.
func (c *Client) EnsureClientKey(ctx context.Context) error {
	return c.signer.EnsureRing(ctx, c.ring, keys.ES256)
}

func buildClientID(tenantID ids.UUID) string { return tenantID.String() + "." + consoleAppID }

func (c *Client) discover(ctx context.Context) (*discovery, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.discovery != nil {
		return c.discovery, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.issuer+discoveryPath, nil)
	if err != nil {
		return nil, err
	}
	var d discovery
	if err = c.sendJSON(req, &d); err != nil {
		return nil, errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi discovery"), err)
	}
	if d.TokenEndpoint == "" || d.JWKSURI == "" {
		return nil, errs.New(domain.ErrProductUnavailable, "Kagi discovery is incomplete")
	}
	c.discovery = &d
	c.keySet = auth.NewRemoteKeySet(d.JWKSURI, auth.WithHTTPClient(c.http))
	return c.discovery, nil
}

func (c *Client) ExchangeCode(ctx context.Context, x domain.CodeExchange) (domain.TokenSet, error) {
	form := url.Values{"grant_type": {"authorization_code"}, "code": {x.Code}, "redirect_uri": {c.redirectURI},
		"code_verifier": {x.CodeVerifier}}
	tokens, err := c.requestToken(ctx, x.TenantID, form, x.Proof)
	if errs.HasCode(err, domain.ErrSessionRequired) {
		return tokens, errs.New(domain.ErrLoginFailed, "Kagi refused the sign-in code")
	}
	return tokens, err
}

func (c *Client) RefreshToken(ctx context.Context, r domain.RefreshRequest) (domain.TokenSet, error) {
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {r.RefreshToken}}
	if r.Resource != "" {
		form.Set("resource", r.Resource)
	}
	return c.requestToken(ctx, r.TenantID, form, r.Proof)
}

type tokenResponse struct {
	AccessToken      string `json:"access_token"`
	TokenType        string `json:"token_type"`
	ExpiresIn        int64  `json:"expires_in"`
	RefreshToken     string `json:"refresh_token"`
	IDToken          string `json:"id_token"`
	Scope            string `json:"scope"`
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
}

func (c *Client) requestToken(ctx context.Context, tenantID ids.UUID, form url.Values, proof *auth.ProofSigner) (domain.TokenSet, error) {
	d, err := c.discover(ctx)
	if err != nil {
		return domain.TokenSet{}, err
	}
	if err = c.addClientAssertion(ctx, form, tenantID, d); err != nil {
		return domain.TokenSet{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.TokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return domain.TokenSet{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	setClientAddress(req)
	dpop, err := proof.SignProof(http.MethodPost, d.TokenEndpoint, "")
	if err != nil {
		return domain.TokenSet{}, err
	}
	req.Header.Set("DPoP", dpop)
	resp, err := c.http.Do(req)
	if err != nil {
		return domain.TokenSet{}, errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi token endpoint"), err)
	}
	defer func() { _ = resp.Body.Close() }()
	var body tokenResponse
	if err = json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&body); err != nil {
		return domain.TokenSet{}, errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi token endpoint answered %d", resp.StatusCode))
	}
	if body.Error != "" || body.AccessToken == "" {
		if body.Error == errorInvalidGrant {
			return domain.TokenSet{}, errs.New(domain.ErrSessionRequired, "Kagi ended the session")
		}
		if body.Error == errorUnauthorizedClient && form.Get("grant_type") == "refresh_token" {
			return domain.TokenSet{}, errs.New(domain.ErrAddressNotAllowed, strings.TrimSpace(body.ErrorDescription))
		}
		return domain.TokenSet{}, errs.New(domain.ErrLoginFailed, strings.TrimSpace(body.Error+" "+body.ErrorDescription))
	}
	return c.buildTokenSet(body), nil
}

// buildTokenSet takes the scopes and the expiry from the access token when it carries them: that is what the
// product enforces. The token came over TLS straight from the token endpoint, so its payload is read as is.
func (c *Client) buildTokenSet(body tokenResponse) domain.TokenSet {
	set := domain.TokenSet{AccessToken: body.AccessToken, RefreshToken: body.RefreshToken, IDToken: body.IDToken,
		Scopes: strings.Fields(body.Scope), ExpiresAt: c.clock.Now().Add(time.Duration(body.ExpiresIn) * time.Second)}
	claims, ok := readUnverifiedClaims(body.AccessToken)
	if !ok {
		return set
	}
	if scope, ok := claims["scope"].(string); ok {
		set.Scopes = strings.Fields(scope)
	}
	if exp, ok := claims["exp"].(float64); ok && body.ExpiresIn == 0 {
		set.ExpiresAt = time.Unix(int64(exp), 0)
	}
	return set
}

func readUnverifiedClaims(raw string) (map[string]any, bool) {
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		return nil, false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, false
	}
	var claims map[string]any
	if json.Unmarshal(payload, &claims) != nil {
		return nil, false
	}
	return claims, true
}

// addClientAssertion signs a private_key_jwt (RFC 7523) of the tenant's console app.
func (c *Client) addClientAssertion(ctx context.Context, form url.Values, tenantID ids.UUID, d *discovery) error {
	clientID := buildClientID(tenantID)
	assertion, err := c.signAssertion(ctx, clientID, []string{d.Issuer, d.TokenEndpoint}, readClientClaims(ctx))
	if err != nil {
		return err
	}
	form.Set("client_id", clientID)
	form.Set("client_assertion_type", assertionType)
	form.Set("client_assertion", assertion)
	return nil
}

// setClientAddress names the browser in X-Forwarded-For: Kagi trusts the console as a proxy (trustedProxies) and
// checks the tenant's IP allowlist against that address at every renewal of a token (ADR 32, point 5).
func setClientAddress(req *http.Request) {
	if ip := domain.ReadClient(req.Context()).IP; ip != "" {
		req.Header.Set("X-Forwarded-For", ip)
	}
}

// readClientClaims puts the browser behind the request in the assertion, as the sign-in does, so Kagi checks the
// tenant's IP allowlist on every renewal of a token (ADR 32, point 5).
func readClientClaims(ctx context.Context) map[string]any {
	client := domain.ReadClient(ctx)
	if client.IP == "" {
		return nil
	}
	return map[string]any{claimClientIP: client.IP, claimUserAgent: client.UserAgent}
}

// signAssertion signs the claims of a client with the newest version of the console ring.
func (c *Client) signAssertion(ctx context.Context, clientID string, audience []string, extra map[string]any) (string, error) {
	version, err := c.readSigningVersion(ctx)
	if err != nil {
		return "", err
	}
	now := c.clock.Now()
	header, err := json.Marshal(map[string]string{"alg": signingAlgorithmES, "kid": version.KID, "typ": "JWT"})
	if err != nil {
		return "", err
	}
	claims := map[string]any{"iss": clientID, "sub": clientID, "aud": audience, "jti": ids.NewV7().String(), "iat": now.Unix(),
		"exp": now.Add(assertionLifetime).Unix()}
	for name, value := range extra {
		claims[name] = value
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	input := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(payload)
	signature, err := c.signer.Sign(ctx, c.ring, version.KID, []byte(input))
	if err != nil {
		return "", err
	}
	return input + "." + base64.RawURLEncoding.EncodeToString(signature), nil
}

func (c *Client) readSigningVersion(ctx context.Context) (keys.SigningKeyVersion, error) {
	versions, err := c.listVersions(ctx)
	if err != nil {
		return keys.SigningKeyVersion{}, err
	}
	if len(versions) == 0 {
		return keys.SigningKeyVersion{}, fmt.Errorf("the ring %s has no key", c.ring)
	}
	newest := versions[0]
	for _, v := range versions[1:] {
		if v.CreatedAt.After(newest.CreatedAt) {
			newest = v
		}
	}
	return newest, nil
}

func (c *Client) listVersions(ctx context.Context) ([]keys.SigningKeyVersion, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.versions != nil && c.clock.Now().Sub(c.readAt) < clientKeysCacheTime {
		return c.versions, nil
	}
	versions, err := c.signer.ListVersions(ctx, c.ring)
	if err != nil {
		return nil, err
	}
	c.versions, c.readAt = versions, c.clock.Now()
	return versions, nil
}

// ListClientKeys is the JWKS Kagi reads to trust the console's assertions (ADR 24, section 2).
func (c *Client) ListClientKeys(ctx context.Context) (jose.JSONWebKeySet, error) {
	versions, err := c.listVersions(ctx)
	if err != nil {
		return jose.JSONWebKeySet{}, err
	}
	set := jose.JSONWebKeySet{Keys: []jose.JSONWebKey{}}
	for _, v := range versions {
		if _, ok := v.PublicKey.(*ecdsa.PublicKey); !ok {
			continue
		}
		set.Keys = append(set.Keys, jose.JSONWebKey{Key: v.PublicKey, KeyID: v.KID, Algorithm: signingAlgorithmES, Use: "sig"})
	}
	return set, nil
}

type idClaims struct {
	jwt.Claims
	Nonce             string   `json:"nonce"`
	TenantID          string   `json:"tid"`
	Name              string   `json:"name"`
	DisplayName       string   `json:"displayName"`
	PreferredUsername string   `json:"preferred_username"`
	AMR               []string `json:"amr"`
}

// VerifyIdentity checks the ID token against Kagi's keys, the console app, the nonce of the login and the tenant
// the login was for. The amr comes from the ID token, or from the access token of the same response.
func (c *Client) VerifyIdentity(ctx context.Context, tokens domain.TokenSet, tenantID ids.UUID, nonce string) (domain.Identity, error) {
	d, err := c.discover(ctx)
	if err != nil {
		return domain.Identity{}, err
	}
	refuse := func(detail string) (domain.Identity, error) {
		return domain.Identity{}, errs.New(domain.ErrLoginFailed, detail)
	}
	parsed, err := jwt.ParseSigned(tokens.IDToken, idTokenAlgorithms)
	if err != nil || len(parsed.Headers) != 1 {
		return refuse("malformed ID token")
	}
	header := parsed.Headers[0]
	key, err := c.keySet.FindKey(ctx, header.KeyID, jose.SignatureAlgorithm(header.Algorithm))
	if err != nil {
		return refuse("ID token signed by an unknown key")
	}
	var claims idClaims
	if err = parsed.Claims(key.Key, &claims); err != nil {
		return refuse("invalid ID token signature")
	}
	err = claims.ValidateWithLeeway(jwt.Expected{Issuer: d.Issuer, AnyAudience: jwt.Audience{buildClientID(tenantID)}, Time: c.clock.Now()},
		30*time.Second)
	if err != nil {
		return refuse("ID token not for this console: " + err.Error())
	}
	if claims.Nonce != nonce {
		return refuse("ID token nonce is not the one of this sign-in")
	}
	tid, err := ids.Parse(claims.TenantID)
	if err != nil || tid != tenantID {
		return refuse("ID token tenant is not the one of this sign-in")
	}
	who := domain.Identity{Subject: claims.Subject, TenantID: tid, Name: cmp.Or(claims.DisplayName, claims.Name, claims.PreferredUsername),
		AMR: claims.AMR}
	if who.AMR == nil {
		who.AMR = readAMR(tokens.AccessToken)
	}
	return who, nil
}

func readAMR(accessToken string) []string {
	claims, ok := readUnverifiedClaims(accessToken)
	if !ok {
		return nil
	}
	raw, _ := claims["amr"].([]any)
	var amr []string
	for _, v := range raw {
		if s, ok := v.(string); ok && !slices.Contains(amr, s) {
			amr = append(amr, s)
		}
	}
	return amr
}

func (c *Client) RevokeToken(ctx context.Context, tenantID ids.UUID, refreshToken string) error {
	d, err := c.discover(ctx)
	if err != nil {
		return err
	}
	if d.RevocationEndpoint == "" {
		return errors.New("kagi announces no revocation endpoint")
	}
	form := url.Values{"token": {refreshToken}, "token_type_hint": {"refresh_token"}}
	if err = c.addClientAssertion(ctx, form, tenantID, d); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.RevocationEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxResponseBytes))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("kagi revocation answered %d", resp.StatusCode)
	}
	return nil
}

func (c *Client) sendJSON(req *http.Request, out any) error {
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %d", req.URL.Redacted(), resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(out)
}
