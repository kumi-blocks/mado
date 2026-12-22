//go:build integration

package integration

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"golang.org/x/net/dns/dnsmessage"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

const (
	ssoClientID     = "kumi-console"
	ssoClientSecret = "federation-secret"
	ssoKeyID        = "idp-e2e"
	ssoDisplayName  = "Acme SSO"
)

// TestTheConsoleInABrowserSignsInThroughTheOrganizationsProvider is the e2e of ADR 34 phases C1 and C2: the real Kagi
// federates an OpenID provider of the tenant, with the domain verified by its TXT record, both by the first admin, who
// a platform operator invited. That admin signs in by password under the provider's button, and Kagi refuses to
// require SSO before an emergency access; an invited person signs in through the provider and enrolls the TOTP, a
// person nobody invited sees the refusal, and the admin sees the person's link. Once the admin is the emergency access
// and SSO is required, the password works only behind the emergency link, always with the second factor.
func TestTheConsoleInABrowserSignsInThroughTheOrganizationsProvider(t *testing.T) {
	ctx := context.Background()
	source := findKagiSource(t)
	if _, err := os.Stat("../../internal/platform/webui/dist/index.html"); err != nil {
		t.Fatalf("build the console first with make web: %v", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	madoURL := fmt.Sprintf("http://localhost:%d", listener.Addr().(*net.TCPAddr).Port)
	k := startKagi(ctx, t, source, madoURL+"/bff/callback", madoURL+"/bff/jwks")
	products := startE2EProducts(t, k.url, []string{"kura"})
	admin := kagiPerson{username: "root", name: "Root Admin"}
	tenant := ids.NewV7()
	token := k.provisionTenant(t, tenant, []string{"kura"})
	provider := startTestIDP(t)
	ana := kagiPerson{username: "ana", name: "Ana"}
	startE2EConsole(ctx, t, listener, madoURL, k, products)
	b := startBrowser(ctx, t)
	password := "Acme-" + ids.NewV7().String()[:18]
	codes := &totpCodes{}

	b.step(t, "the invited admin verifies the email domain and adds the provider", func(t *testing.T) {
		b.open(t, madoURL+"/")
		b.waitPathPrefix(t, madoURL+"/sign-in")
		signInOperator(t, b)
		inviteFirstAdmin(t, b, madoURL, tenant, admin)
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
		acceptInvitation(t, b, k, madoURL, admin, password)
		b.fill(t, "#email", admin.readEmail())
		b.clickButton(t, "Continue")
		b.fill(t, "#password", password)
		b.clickButton(t, "Sign in")
		b.clickButton(t, "Show the QR code")
		codes.secret = b.readValue(t, `input[aria-label="Setup key"]`)
		b.fill(t, "#passcode", codes.readFresh(t))
		b.clickButton(t, "Verify")
		b.clickButton(t, "Continue to the console")
		b.waitText(t, "Contracted")
		federate(t, b, k, provider)
		k.callAPI(t, token, http.MethodPost, "/v1/users", toJSON(t, map[string]any{"username": ana.username,
			"display_name": ana.name, "email": ana.readEmail(), "initial_credential": "sso", "profiles": []string{"auditor"}}),
			http.StatusCreated, nil)
		k.callAPI(t, token, http.MethodPost, "/v1/users", toJSON(t, map[string]any{"username": "carl",
			"email": "carl@acme.test", "password": "Carl-" + ids.NewV7().String()[:18], "profiles": []string{"auditor"}}),
			http.StatusCreated, nil)
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
	})

	b.step(t, "the admin signs in by password under the provider and cannot require SSO without an emergency access", func(t *testing.T) {
		b.fill(t, "#email", admin.readEmail())
		b.clickButton(t, "Continue")
		b.waitText(t, "Continue with "+ssoDisplayName)
		b.shot(t, "30-sso-provider-and-password")
		b.fill(t, "#password", password)
		b.clickButton(t, "Sign in")
		b.fill(t, "#passcode", codes.readFresh(t))
		b.clickButton(t, "Verify")
		b.waitText(t, "Contracted")
		checkSSOPolicyLocked(t, b)
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
	})

	b.step(t, "an invited person signs in through the provider and enrolls the second factor", func(t *testing.T) {
		provider.signInAs("sub-ana", ana.readEmail())
		b.fill(t, "#email", ana.readEmail())
		b.clickButton(t, "Continue")
		b.clickButton(t, "Continue with "+ssoDisplayName)
		b.waitPathPrefix(t, madoURL+"/sign-in?sso=continue")
		if location := b.readLocation(t); strings.Contains(location, "code=") {
			t.Errorf("back from the provider the browser is at %s", location)
		}
		b.clickButton(t, "Show the QR code")
		anaCodes := &totpCodes{secret: b.readValue(t, `input[aria-label="Setup key"]`)}
		b.shot(t, "31-sso-mfa-setup")
		b.fill(t, "#passcode", anaCodes.readFresh(t))
		b.clickButton(t, "Verify")
		b.clickButton(t, "Continue to the console")
		b.run(t, chromedp.WaitVisible(`[data-testid="user-menu"]`, chromedp.ByQuery))
		if name := b.readSignedInName(t); name != ana.name {
			t.Fatalf("signed in through the provider as %q, want %q", name, ana.name)
		}
		b.shot(t, "32-sso-signed-in")
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
	})

	b.step(t, "a person nobody invited sees the refusal", func(t *testing.T) {
		provider.signInAs("sub-bia", "bia@acme.test")
		b.fill(t, "#email", "bia@acme.test")
		b.clickButton(t, "Continue")
		b.clickButton(t, "Continue with "+ssoDisplayName)
		b.waitPathPrefix(t, madoURL+"/sign-in?sso_error=failed")
		b.waitText(t, "Your organization's identity provider did not sign you in to the console.")
		b.shot(t, "33-sso-refused")
	})

	b.step(t, "the admin sees the link of the person to the provider", func(t *testing.T) {
		b.signIn(t, admin.readEmail(), password, codes)
		b.waitText(t, "Contracted")
		b.clickLink(t, "Team")
		b.clickLink(t, ana.username)
		b.waitText(t, "Email when linked")
		b.shot(t, "34-sso-person-links")
	})

	b.step(t, "the emergency access signs in by password with the second factor while SSO is required", func(t *testing.T) {
		requireSSO(t, b, admin)
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
		b.fill(t, "#email", admin.readEmail())
		b.clickButton(t, "Continue")
		b.waitText(t, "Continue with "+ssoDisplayName)
		var shown bool
		b.run(t, chromedp.Evaluate(`document.querySelector("#password") !== null`, &shown))
		if shown {
			t.Fatal("the password shows while the organization requires SSO")
		}
		b.clickButton(t, "Emergency access with password")
		b.shot(t, "35-sso-emergency")
		b.fill(t, "#password", password)
		b.clickButton(t, "Sign in")
		b.fill(t, "#passcode", codes.readFresh(t))
		b.clickButton(t, "Verify")
		b.waitText(t, "Contracted")
		if name := b.readSignedInName(t); name != admin.name {
			t.Fatalf("the emergency access signed in as %q, want %q", name, admin.name)
		}
	})
}

// federate claims and verifies the tenant's email domain by its TXT record and adds the provider (ADR 34, points 1
// and 6), as the admin signed in: only a person changes how a tenant signs in (ADR 42).
func federate(t *testing.T, b *e2eBrowser, k *realKagi, provider *testIDP) {
	t.Helper()
	var claim struct {
		TXTName  string `json:"txt_name"`
		TXTValue string `json:"txt_value"`
	}
	raw := b.callKagi(t, http.MethodPost, "/v1/identity-domains", map[string]string{"domain": "acme.test"}, http.StatusCreated)
	if err := json.Unmarshal([]byte(raw), &claim); err != nil {
		t.Fatal(err)
	}
	k.dns.setTXT(claim.TXTName, claim.TXTValue)
	b.callKagi(t, http.MethodPost, "/v1/identity-domains/acme.test/verify", nil, http.StatusOK)
	b.callKagi(t, http.MethodPost, "/v1/identity-providers", map[string]string{"name": "corp-sso",
		"type": "oidc", "display_name": ssoDisplayName, "issuer": provider.server.URL, "client_id": ssoClientID,
		"client_secret": ssoClientSecret}, http.StatusCreated)
}

// checkSSOPolicyLocked asks to require SSO in Settings > Security before anyone is the emergency access: the
// confirmation says how many passwords Kagi would clear, everyone's, and Kagi's sso_policy_locked shows in the console's
// words.
func checkSSOPolicyLocked(t *testing.T, b *e2eBrowser) {
	t.Helper()
	b.clickButton(t, "Settings")
	b.clickDialogButton(t, "Security")
	b.click(t, `//*[@role="tab" and normalize-space()="SSO policy"]`)
	b.waitText(t, "Optional: people may also sign in with a password")
	b.clickDialogButton(t, "Require single sign-on")
	b.waitText(t, "Saving makes 3 passwords unusable")
	b.click(t, `//*[@role="alertdialog"]//button[normalize-space()="Require single sign-on"]`)
	b.waitText(t, "SSO can be required only with a provider on the console")
	b.shot(t, "36-sso-policy-locked")
	b.click(t, `//*[@role="alertdialog"]//button[normalize-space()="Cancel"]`)
	b.clickDialogButton(t, "Close")
}

// requireSSO marks the admin as the emergency access and requires SSO in Settings > Security, where the confirmation
// says how many passwords it clears: everyone's but root's.
func requireSSO(t *testing.T, b *e2eBrowser, admin kagiPerson) {
	t.Helper()
	b.clickButton(t, "Settings")
	b.clickDialogButton(t, "Security")
	b.click(t, `//*[@role="tab" and normalize-space()="SSO policy"]`)
	b.waitText(t, "Optional: people may also sign in with a password")
	b.click(t, fmt.Sprintf(`//*[@role="switch" and @aria-label="Emergency access of %s"]`, admin.username))
	b.waitText(t, admin.username+" is an emergency access")
	b.clickDialogButton(t, "Require single sign-on")
	b.waitText(t, "Saving makes 2 passwords unusable")
	b.shot(t, "36-sso-require")
	b.click(t, `//*[@role="alertdialog"]//button[normalize-space()="Require single sign-on"]`)
	b.waitText(t, "Required for everyone")
	b.clickDialogButton(t, "Close")
}

// testIDP is the tenant's OpenID provider: it signs id tokens with its own key, answers the authorization request at
// once for the person the test puts in next, and redeems each code once with the PKCE verifier and the client secret.
type testIDP struct {
	server *httptest.Server
	key    *rsa.PrivateKey
	mu     sync.Mutex
	next   map[string]any
	codes  map[string]idpGrant
	tokens map[string]string
}

type idpGrant struct {
	claims                        map[string]any
	nonce, challenge, redirectURI string
}

func startTestIDP(t *testing.T) *testIDP {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	p := &testIDP{key: key, codes: map[string]idpGrant{}, tokens: map[string]string{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{
			"issuer": p.server.URL, "authorization_endpoint": p.server.URL + "/authorize", "token_endpoint": p.server.URL + "/token",
			"userinfo_endpoint": p.server.URL + "/userinfo", "jwks_uri": p.server.URL + "/jwks",
		})
	})
	mux.HandleFunc("GET /jwks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, KeyID: ssoKeyID,
			Algorithm: string(jose.RS256), Use: "sig"}}})
	})
	mux.HandleFunc("GET /authorize", p.authorize)
	mux.HandleFunc("POST /token", p.token)
	mux.HandleFunc("GET /userinfo", p.userinfo)
	p.server = httptest.NewServer(mux)
	t.Cleanup(p.server.Close)
	return p
}

// signInAs puts the person of the next authorization request, with a verified email.
func (p *testIDP) signInAs(subject, email string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.next = map[string]any{"sub": subject, "email": email, "email_verified": true}
}

func (p *testIDP) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("client_id") != ssoClientID || q.Get("code_challenge_method") != "S256" || q.Get("nonce") == "" || q.Get("state") == "" {
		http.Error(w, "bad authorization request", http.StatusBadRequest)
		return
	}
	p.mu.Lock()
	code := ids.NewV7().String()
	p.codes[code] = idpGrant{claims: p.next, nonce: q.Get("nonce"), challenge: q.Get("code_challenge"), redirectURI: q.Get("redirect_uri")}
	p.mu.Unlock()
	back, err := url.Parse(q.Get("redirect_uri"))
	if err != nil {
		http.Error(w, "bad redirect_uri", http.StatusBadRequest)
		return
	}
	back.RawQuery = url.Values{"code": {code}, "state": {q.Get("state")}}.Encode()
	http.Redirect(w, r, back.String(), http.StatusFound)
}

func (p *testIDP) token(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	id, secret, ok := r.BasicAuth()
	if !ok {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	p.mu.Lock()
	grant, found := p.codes[r.PostForm.Get("code")]
	delete(p.codes, r.PostForm.Get("code"))
	p.mu.Unlock()
	sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
	if !found || id != ssoClientID || secret != ssoClientSecret || base64.RawURLEncoding.EncodeToString(sum[:]) != grant.challenge ||
		r.PostForm.Get("redirect_uri") != grant.redirectURI {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_grant"})
		return
	}
	now := time.Now()
	claims := map[string]any{"iss": p.server.URL, "aud": ssoClientID, "nonce": grant.nonce, "iat": now.Unix(),
		"exp": now.Add(5 * time.Minute).Unix()}
	for k, v := range grant.claims {
		claims[k] = v
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: p.key, KeyID: ssoKeyID}}, nil)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	idToken, err := jwt.Signed(signer).Claims(claims).Serialize()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	access := ids.NewV7().String()
	p.mu.Lock()
	p.tokens[access], _ = grant.claims["sub"].(string)
	p.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"access_token": access, "token_type": "Bearer", "expires_in": 300, "id_token": idToken})
}

func (p *testIDP) userinfo(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	subject := p.tokens[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
	p.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"sub": subject})
}

// testDNS is a DNS server over UDP that answers the TXT records the test gives it, and NXDOMAIN otherwise.
type testDNS struct {
	addr    string
	conn    net.PacketConn
	mu      sync.Mutex
	records map[string][]string
}

func startTestDNS(t *testing.T) *testDNS {
	t.Helper()
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := &testDNS{addr: conn.LocalAddr().String(), conn: conn, records: map[string][]string{}}
	go s.serve()
	t.Cleanup(func() { _ = conn.Close() })
	return s
}

func (s *testDNS) setTXT(name string, values ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.records[normalizeDNSName(name)] = values
}

func (s *testDNS) serve() {
	buf := make([]byte, 1500)
	for {
		n, addr, err := s.conn.ReadFrom(buf)
		if err != nil {
			return
		}
		if answer, err := s.buildAnswer(buf[:n]); err == nil {
			_, _ = s.conn.WriteTo(answer, addr)
		}
	}
}

func (s *testDNS) buildAnswer(query []byte) ([]byte, error) {
	var parser dnsmessage.Parser
	header, err := parser.Start(query)
	if err != nil {
		return nil, err
	}
	question, err := parser.Question()
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	values := s.records[normalizeDNSName(question.Name.String())]
	s.mu.Unlock()
	header.Response, header.Authoritative, header.RCode = true, true, dnsmessage.RCodeSuccess
	if len(values) == 0 {
		header.RCode = dnsmessage.RCodeNameError
	}
	builder := dnsmessage.NewBuilder(nil, header)
	builder.EnableCompression()
	if err = builder.StartQuestions(); err != nil {
		return nil, err
	}
	if err = builder.Question(question); err != nil {
		return nil, err
	}
	if err = builder.StartAnswers(); err != nil {
		return nil, err
	}
	if question.Type == dnsmessage.TypeTXT {
		for _, value := range values {
			resource := dnsmessage.ResourceHeader{Name: question.Name, Type: dnsmessage.TypeTXT, Class: dnsmessage.ClassINET, TTL: 1}
			if err = builder.TXTResource(resource, dnsmessage.TXTResource{TXT: []string{value}}); err != nil {
				return nil, err
			}
		}
	}
	return builder.Finish()
}

func normalizeDNSName(name string) string { return strings.TrimSuffix(strings.ToLower(name), ".") }
