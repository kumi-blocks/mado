//go:build integration

package integration

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log/slog"
	mathrand "math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/chromedp"

	"github.com/kumi-blocks/libs/kumi-auth/go/serviceclient"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"
	"github.com/kumi-blocks/libs/kumi-testkit/go/kafkatest"
	"github.com/kumi-blocks/libs/kumi-testkit/go/miniotest"
	"github.com/kumi-blocks/libs/kumi-testkit/go/pgtest"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
)

const (
	kagiSourceEnv    = "MADO_E2E_KAGI_DIR"
	kagiRootUser     = "root"
	kagiRootEmail    = "root@example.com"
	kagiRootPassword = "correct horse battery staple"
	mailpitImage     = "axllent/mailpit:v1.27"
)

type realKagi struct {
	url      string
	platform ids.UUID
	log      string
	// mailAPI is the API of the SMTP test server Kagi sends the reset links to, Kumi's own provider of the SaaS.
	mailAPI string
	// dns is the DNS Kagi reads the TXT records of the email domains from (ADR 34, point 6).
	dns *testDNS
	// casdoor is the engine's database, where the test seeds what no route gives.
	casdoor pgtest.Database
	// kanri signs in as the Kanri, by a key Kagi reads at KAGI_SERVICES.
	kanri *serviceclient.Client
}

// findKagiSource answers the Kagi repository the e2e builds, next to this one unless MADO_E2E_KAGI_DIR says otherwise.
func findKagiSource(t *testing.T) string {
	t.Helper()
	named := os.Getenv(kagiSourceEnv)
	dir := named
	if named == "" {
		dir = "../../../kagi"
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(dir, "conf", "app.conf")); err != nil {
		if named != "" {
			t.Fatalf("%s=%q is not the Kagi repository: %v", kagiSourceEnv, named, err)
		}
		t.Skipf("the e2e needs the Kagi repository: set %s (%v)", kagiSourceEnv, err)
	}
	return dir
}

// kagiBrandingBucket is where the real Kagi keeps the tenants' logos, on MinIO (ADR 33).
const kagiBrandingBucket = "kagi-branding"

func startKagi(ctx context.Context, t *testing.T, source, consoleRedirect, consoleJWKS string) *realKagi {
	t.Helper()
	smtpAddr, mailAPI := startMailpit(ctx, t)
	broker, err := kafkatest.Start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(broker.Terminate)
	if err = broker.CreateTopics(ctx, 1, "kagi.access.v1", "kagi.key.v1", "kagi.audit.v1"); err != nil {
		t.Fatal(err)
	}
	storage, err := miniotest.Start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(storage.Terminate)
	if err = storage.CreateBucket(ctx, kagiBrandingBucket, false); err != nil {
		t.Fatal(err)
	}
	suffix := strings.ReplaceAll(ids.NewV7().String(), "-", "")
	casdoor, err := postgresServer.CreateDatabase(ctx, "casdoor_"+suffix)
	if err != nil {
		t.Fatal(err)
	}
	kagiDB, err := postgresServer.CreateDatabase(ctx, "kagi_"+suffix)
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	binary := filepath.Join(dir, "kagi")
	build := exec.Command("go", "build", "-tags", "kumi", "-o", binary, ".")
	build.Dir = source
	if raw, buildErr := build.CombinedOutput(); buildErr != nil {
		t.Fatalf("build Kagi: %v\n%s", buildErr, raw)
	}
	port := findFreePort(t)
	conf, err := os.ReadFile(filepath.Join(source, "conf", "app.conf"))
	if err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(dir, "conf", "app.conf"),
		[]byte(strings.Replace(string(conf), "httpport = 8000", fmt.Sprintf("httpport = %d", port), 1)))
	keysDir := writeKagiKeys(t, dir)

	k := &realKagi{url: fmt.Sprintf("http://localhost:%d", port), platform: ids.NewV7(), log: filepath.Join(dir, "kagi.log"),
		mailAPI: mailAPI, dns: startTestDNS(t), casdoor: casdoor}
	kanriJWKS := k.startKanri(t)
	consoleOrigin := strings.TrimSuffix(consoleRedirect, "/bff/callback")
	cmd := exec.Command(binary)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"driverName=postgres",
		"dataSourceName="+buildCasdoorDataSource(t, casdoor.AdminURL),
		"dbName=casdoor_"+suffix,
		"origin="+k.url,
		"OTEL_SDK_DISABLED=true",
		"KUMI_INSTALLATION=saas",
		"KEYS_PROVIDER=local",
		"KEYS_LOCAL_DIR="+keysDir,
		"KEYS_SIGNING_RING=kumi-access",
		"KEYS_CIPHER_KEY=kagi-cipher",
		"DATABASE_URL="+kagiDB.AppURL,
		"DATABASE_MIGRATION_URL="+kagiDB.AdminURL,
		"DATABASE_APP_ROLE="+pgtest.AppRole,
		"DATABASE_SCHEMA=kumi",
		"KAFKA_BROKERS="+strings.Join(broker.Seeds, ","),
		"KAGI_SERVICES=kanri="+kanriJWKS,
		"KAGI_CONSOLE_REDIRECT_URIS="+consoleRedirect,
		"KAGI_CONSOLE_JWKS_URI="+consoleJWKS,
		"KAGI_MESSAGING_PRIVATE_HOSTS=true",
		"KAGI_PASSWORD_RESET_EMAIL=env",
		"KAGI_CONSOLE_URL="+consoleOrigin,
		"KAGI_PASSWORD_RESET_SMTP_HOST="+smtpAddr.Hostname(),
		"KAGI_PASSWORD_RESET_SMTP_PORT="+smtpAddr.Port(),
		"KAGI_PASSWORD_RESET_FROM_ADDRESS=no-reply@kumi.test",
		"trustedProxies=127.0.0.1,::1",
		"KAGI_SECOND_OPERATOR=off",
		"DEPLOYMENT_ENV=local",
		"KAGI_BOOTSTRAP_ADMIN_USERNAME="+kagiRootUser,
		"KAGI_BOOTSTRAP_ADMIN_EMAIL="+kagiRootEmail,
		"KAGI_BOOTSTRAP_ADMIN_PASSWORD="+kagiRootPassword,
		"AUTH_ISSUER="+k.url,
		"TENANCY_TENANT_ID="+k.platform.String(),
		fmt.Sprintf("ADMIN_ADDR=127.0.0.1:%d", findFreePort(t)),
		"KAGI_BRANDING_BUCKET="+kagiBrandingBucket,
		"KAGI_DNS_SERVER="+k.dns.addr,
		"KAGI_IDP_PRIVATE_HOSTS=true",
		"STORAGE_PROVIDER=s3",
		"STORAGE_S3_ENDPOINT="+storage.Endpoint,
		"STORAGE_S3_REGION="+miniotest.Region,
		"STORAGE_S3_SECURE=false",
		"STORAGE_S3_PATH_STYLE=true",
		"STORAGE_S3_ACCESS_KEY="+miniotest.AccessKey,
		"STORAGE_S3_SECRET_KEY="+miniotest.SecretKey,
		"STORAGE_REQUIRE_ENCRYPTION=true",
	)
	logFile, err := os.Create(k.log)
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stdout, cmd.Stderr = logFile, logFile
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = logFile.Close()
		if t.Failed() {
			raw, _ := os.ReadFile(k.log)
			t.Logf("kagi log:\n%s", tail(string(raw), 6000))
		}
	})
	return k
}

// startKanri serves the public keys of the Kanri and answers their address.
func (k *realKagi) startKanri(t *testing.T) string {
	t.Helper()
	signer, _ := keystest.NewKeys(t, "kanri")
	ring, err := serviceclient.NewRing(signer.Signer(), "kanri-client")
	if err != nil {
		t.Fatal(err)
	}
	if err = ring.Ensure(t.Context()); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(ring.NewJWKSHandler(slog.New(slog.DiscardHandler)))
	t.Cleanup(server.Close)
	k.kanri, err = serviceclient.NewClient(serviceclient.Config{ClientID: k.platform.String() + ".kanri", Issuer: k.url,
		TokenURL: k.url + "/api/login/oauth/access_token", Audience: "kagi", Scopes: []string{"kagi:tenants:apply"}, Timeout: 10 * time.Second}, ring)
	if err != nil {
		t.Fatal(err)
	}
	return server.URL
}

// issueKanriToken waits for Kagi, since the first token is also the sign that it started.
func (k *realKagi) issueKanriToken(t *testing.T) string {
	t.Helper()
	deadline := time.Now().Add(2 * time.Minute)
	for {
		token, err := k.kanri.ReadToken(t.Context())
		if err == nil {
			return token
		}
		if time.Now().After(deadline) {
			t.Fatalf("token of the Kanri: %v", err)
		}
		time.Sleep(time.Second)
	}
}

// startMailpit starts the SMTP test server and answers its SMTP address and the URL of its API.
func startMailpit(ctx context.Context, t *testing.T) (*url.URL, string) {
	t.Helper()
	c, err := testcontainers.GenericContainer(ctx, testcontainers.GenericContainerRequest{
		ContainerRequest: testcontainers.ContainerRequest{
			Image:        mailpitImage,
			ExposedPorts: []string{"1025/tcp", "8025/tcp"},
			WaitingFor:   wait.ForHTTP("/livez").WithPort("8025/tcp").WithStartupTimeout(time.Minute),
		},
		Started: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = testcontainers.TerminateContainer(c) })
	host, err := c.Host(ctx)
	if err != nil {
		t.Fatal(err)
	}
	smtpPort, err := c.MappedPort(ctx, "1025/tcp")
	if err != nil {
		t.Fatal(err)
	}
	apiPort, err := c.MappedPort(ctx, "8025/tcp")
	if err != nil {
		t.Fatal(err)
	}
	return &url.URL{Host: net.JoinHostPort(host, smtpPort.Port())}, "http://" + net.JoinHostPort(host, apiPort.Port())
}

// readResetLink waits for the reset email to the address and answers its console link.
func (k *realKagi) readResetLink(t *testing.T, to, consoleOrigin string) string {
	t.Helper()
	return k.readEmailLink(t, to, consoleOrigin+"/reset-password#token=")
}

// readEmailLink waits for an email to the address with a link of the prefix, in its text and in its HTML, and answers
// the link of the newest one.
func (k *realKagi) readEmailLink(t *testing.T, to, prefix string) string {
	t.Helper()
	deadline := time.Now().Add(time.Minute)
	for {
		var found struct {
			Messages []struct {
				ID string `json:"ID"`
			} `json:"messages"`
		}
		readMailpit(t, k.mailAPI+"/api/v1/search?query="+url.QueryEscape("to:"+to), &found)
		for _, message := range found.Messages {
			var content struct {
				Text string `json:"Text"`
				HTML string `json:"HTML"`
			}
			readMailpit(t, k.mailAPI+"/api/v1/message/"+message.ID, &content)
			if _, token, ok := strings.Cut(content.Text, prefix); ok && strings.Contains(content.HTML, prefix) {
				return prefix + strings.Fields(token)[0]
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("no email to %s with a link to %s", to, prefix)
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func readMailpit(t *testing.T, target string, out any) {
	t.Helper()
	resp, err := http.Get(target)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET %s = %d", target, resp.StatusCode)
	}
	if err = json.NewDecoder(resp.Body).Decode(out); err != nil {
		t.Fatal(err)
	}
}

// issueToken answers a token with the scopes, or with every one the app holds when it names none. It waits for Kagi,
// since the first token is also the sign that it started.
func (k *realKagi) issueToken(t *testing.T, clientID, secret string, scopes ...string) string {
	t.Helper()
	form := url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {secret}}
	if len(scopes) > 0 {
		form.Set("scope", strings.Join(scopes, " "))
	}
	deadline := time.Now().Add(2 * time.Minute)
	for {
		resp, err := http.PostForm(k.url+"/api/login/oauth/access_token", form)
		if err == nil {
			var body struct {
				AccessToken string `json:"access_token"`
			}
			raw, _ := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK && json.Unmarshal(raw, &body) == nil && body.AccessToken != "" {
				return body.AccessToken
			}
			err = fmt.Errorf("%d %s", resp.StatusCode, tail(string(raw), 400))
		}
		if time.Now().After(deadline) {
			t.Fatalf("token of %s: %v", clientID, err)
		}
		time.Sleep(time.Second)
	}
}

func (k *realKagi) callAPI(t *testing.T, token, method, path, body string, out any) {
	t.Helper()
	req, err := http.NewRequest(method, k.url+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", ids.NewV7().String())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("%s %s = %d: %s", method, path, resp.StatusCode, tail(string(raw), 800))
	}
	if out != nil {
		if err = json.Unmarshal(raw, out); err != nil {
			t.Fatal(err)
		}
	}
}

type kagiPerson struct {
	username string
	name     string
}

func (p kagiPerson) readEmail() string { return p.username + "@acme.test" }

// provisionTenant does what the Kanri does for a new tenant, with the Kanri's own app, the only one that may apply the
// state of a tenant. The tenant lets its people reset a forgotten password. It answers the token of an app of the tenant.
func (k *realKagi) provisionTenant(t *testing.T, tenant ids.UUID, products []string) string {
	t.Helper()
	kanriToken := k.issueKanriToken(t)
	productsJSON := toJSON(t, products)
	for version, status := range []string{"provisioning", "active"} {
		body := fmt.Sprintf(`{"status":%q,"products":%s,"version":%d}`, status, productsJSON, version+1)
		k.callAPI(t, kanriToken, http.MethodPut, "/v1/tenants/"+tenant.String(), body, nil)
	}
	clientID, secret := k.seedApp(t, tenant, append([]string{"kagi:users:read", "kagi:users:write", "kagi:policies:write"}, e2eAdminScopes...))
	token := k.issueToken(t, clientID, secret, "kagi:users:read", "kagi:users:write", "kagi:policies:write")
	k.callAPI(t, token, http.MethodPut, "/v1/password-recovery", `{"enabled":true}`, nil)
	return token
}

// seedApp writes an app of the test straight in the engine's database, as a copy of the tenant's console: a customer's
// app comes from its admin, who does not exist yet.
func (k *realKagi) seedApp(t *testing.T, tenant ids.UUID, scopes []string) (clientID, secret string) {
	t.Helper()
	const appID = "0199aaaa-0000-7000-8000-0000000000e2"
	clientID, secret = tenant.String()+"."+appID, ids.NewV7().String()
	items := make([]map[string]string, 0, len(scopes))
	for _, scope := range scopes {
		items = append(items, map[string]string{"name": scope, "displayName": scope, "description": scope})
	}
	columns := toJSON(t, map[string]string{
		"name": tenant.String() + "-" + appID, "display_name": "Seeded", "client_id": clientID, "client_secret": secret, "scopes": toJSON(t, items),
		"tags": `["kumi:m2m"]`, "grant_types": `["client_credentials"]`, "redirect_uris": "[]", "providers": "[]", "signin_methods": "[]",
		"token_attributes": "[]", "federated_credentials": "[]", "token_endpoint_auth_method": "",
	})
	if err := k.casdoor.Exec(t.Context(), fmt.Sprintf(`INSERT INTO application SELECT (jsonb_populate_record(a, '%s'::jsonb)).* FROM application a
		WHERE client_id = '%s.console'`, columns, tenant)); err != nil {
		t.Fatal(err)
	}
	return clientID, secret
}

func writeKagiKeys(t *testing.T, dir string) string {
	t.Helper()
	keysDir := filepath.Join(dir, "keys")
	for _, ring := range []string{"kumi-access", "kumi-access-id-token"} {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		der, err := x509.MarshalPKCS8PrivateKey(key)
		if err != nil {
			t.Fatal(err)
		}
		writeTestFile(t, filepath.Join(keysDir, ring, "v1.pem"), pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	}
	master := make([]byte, 32)
	if _, err := rand.Read(master); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(keysDir, "kagi-cipher", "v1"), []byte(base64.StdEncoding.EncodeToString(master)))
	return keysDir
}

func buildCasdoorDataSource(t *testing.T, adminURL string) string {
	t.Helper()
	u, err := url.Parse(adminURL)
	if err != nil {
		t.Fatal(err)
	}
	password, _ := u.User.Password()
	return fmt.Sprintf("user=%s password=%s host=%s port=%s sslmode=disable dbname=%s", u.User.Username(), password,
		u.Hostname(), u.Port(), strings.TrimPrefix(u.Path, "/"))
}

func writeTestFile(t *testing.T, path string, content []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
}

// findFreePort answers a free port for a process that binds it later. It stays below the ports a system gives to who
// asks for any (32768 on Linux, 49152 on macOS), or a server of the test could take it before the process starts.
func findFreePort(t *testing.T) int {
	t.Helper()
	const first, last, tries = 20_000, 32_000, 50
	for range tries {
		port := first + mathrand.IntN(last-first)
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			_ = l.Close()
			return port
		}
	}
	t.Fatalf("no free port in %d tries", tries)
	return 0
}

func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[len(s)-n:]
}

func toJSON(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// checkReversal reverses, from its page, the transaction the admin just posted: the reversal inverts its legs, goes
// with its own Idempotency-Key and the console opens it.
func checkReversal(t *testing.T, b *e2eBrowser, madoURL string, products *e2eProducts) {
	t.Helper()
	before := products.readTransactions()
	if len(before) != 1 {
		t.Fatalf("the reversal needs the one transaction posted before, Kura has %v", before)
	}
	original := before[0]
	b.clickButton(t, "Reverse transaction")
	b.click(t, `//*[@role="alertdialog"]//button[normalize-space()="Reverse transaction"]`)
	b.waitText(t, "Transaction reversed")
	posted := products.readTransactions()
	if len(posted) != 2 {
		t.Fatalf("transactions = %v", posted)
	}
	reversal := posted[1]
	if reversal["reversal_of"] != original["id"] || reversal["type"] != "reversal" {
		t.Errorf("reversal = %v", reversal)
	}
	if key, _ := reversal["idempotency_key"].(string); key == "" || key == original["idempotency_key"] {
		t.Errorf("the reversal went with the Idempotency-Key %q", key)
	}
	b.waitPathPrefix(t, madoURL+"/ledger/transactions/"+fmt.Sprint(reversal["id"]))
	b.shot(t, "09b-reversal")
}

// signInOperator signs the platform's bootstrap admin in on the console's screen for the first time: a password
// change when Kagi asks one and the second factor the platform tenant requires, enrolled on the spot. It answers the
// password and the codes, to sign in again.
func signInOperator(t *testing.T, b *e2eBrowser) (string, *totpCodes) {
	t.Helper()
	password := kagiRootPassword
	b.fill(t, "#email", kagiRootEmail)
	b.clickButton(t, "Continue")
	b.fill(t, "#password", password)
	b.clickButton(t, "Sign in")
	if waitAnyText(t, b, "Change password", "Show the QR code") == "Change password" {
		password = "Root-" + ids.NewV7().String()[:18]
		b.fill(t, "#new-password", password)
		b.fill(t, "#confirm-password", password)
		b.clickButton(t, "Change password")
	}
	b.clickButton(t, "Show the QR code")
	codes := &totpCodes{secret: b.readValue(t, `input[aria-label="Setup key"]`)}
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.waitText(t, "Save your recovery codes")
	b.clickButton(t, "Continue to the console")
	b.run(t, chromedp.WaitVisible(`//nav[@aria-label="Main"]//a[normalize-space()="Plans"]`, chromedp.BySearch))
	return password, codes
}

// checkPlanVersion creates a plan in Operations > Plans and publishes its first version in the editor, which sends
// Kanri the product's rate and meter. Kanri asks for a recent second factor first: the operator signs in again, where the
// console tells the code of the last sign-in from a wrong one, finds the form as it was and nothing sent, and confirms it (ADR 40).
func checkPlanVersion(t *testing.T, b *e2eBrowser, madoURL string, products *e2eProducts, password string, codes *totpCodes) {
	t.Helper()
	b.clickLink(t, "Plans")
	b.waitText(t, "No plans yet")
	b.clickButton(t, "Create plan")
	b.fill(t, "#plan-id", "e2e-plan")
	b.fill(t, "#plan-name", "E2E plan")
	products.expireMFA()
	b.clickDialogButton(t, "Create plan")
	b.waitPathPrefix(t, madoURL+"/sign-in?return_to=%2Fops%2Fplans&step_up=true")
	b.shot(t, "16-step-up")
	b.openMFA(t, kagiRootEmail, password)
	b.fill(t, "#passcode", codes.used)
	b.clickButton(t, "Verify")
	b.waitText(t, "You already used this code. Wait for the app to show the next one.")
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.waitPathPrefix(t, madoURL+"/ops/plans")
	if name := b.readValue(t, "#plan-name"); name != "E2E plan" || len(products.readPlans()) != 0 {
		t.Fatalf("after the step-up the form has %q and Kanri has %v", name, products.readPlans())
	}
	b.clickDialogButton(t, "Create plan")
	b.waitPathPrefix(t, madoURL+"/ops/plans/e2e-plan")
	b.waitText(t, "No versions yet")
	b.clickLink(t, "New version")
	b.waitPathPrefix(t, madoURL+"/ops/plans/e2e-plan/new-version")
	b.fill(t, "#product-0-rps", "50")
	b.fill(t, "#product-0-burst", "100")
	b.clickButton(t, "Add meter")
	b.fill(t, "#product-0-meter-0-name", "transactions")
	b.fill(t, "#product-0-meter-0-included", "1000")
	b.fill(t, "#extension-nagare-rps", "10")
	b.fill(t, "#extension-nagare-burst", "20")
	b.shot(t, "16-plan-version-editor")
	b.clickButton(t, "Publish version 1")
	b.waitText(t, "What version 1 gives")
	b.shot(t, "17-plan-version")
	plans := products.readPlans()
	if len(plans) != 1 {
		t.Fatalf("plans = %v", plans)
	}
	versions, _ := plans[0]["versions"].([]map[string]any)
	if len(versions) != 1 {
		t.Fatalf("versions = %v", versions)
	}
	if terms := fmt.Sprint(versions[0]["products"]); !strings.Contains(terms, "rps:50") || !strings.Contains(terms, "name:transactions") {
		t.Errorf("version 1 gives %s", terms)
	}
	if terms := fmt.Sprint(versions[0]["extensions"]); !strings.Contains(terms, "nagare") || strings.Contains(terms, "kiroku") {
		t.Errorf("version 1 limits the extensions with %s", terms)
	}
}

// waitAnyText waits until the page shows one of the texts and answers it.
func waitAnyText(t *testing.T, b *e2eBrowser, texts ...string) string {
	t.Helper()
	deadline := time.Now().Add(pageTimeout)
	for {
		page := b.readText(t)
		for _, text := range texts {
			if strings.Contains(page, text) {
				return text
			}
		}
		if time.Now().After(deadline) {
			redacted := b.readRedacted()
			t.Fatalf("none of %v at %s:\n%s", texts, redacted.Location, tail(redacted.Text, 1500))
		}
		time.Sleep(300 * time.Millisecond)
	}
}
