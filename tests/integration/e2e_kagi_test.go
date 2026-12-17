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
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-testkit/go/kafkatest"
	"github.com/kumi-blocks/libs/kumi-testkit/go/pgtest"
)

const (
	kagiSourceEnv     = "MADO_E2E_KAGI_DIR"
	kagiPlatformToken = "platform-admin-secret-for-the-e2e"
	kagiRootUser      = "root"
	kagiRootPassword  = "correct horse battery staple"
)

type realKagi struct {
	url      string
	platform ids.UUID
	casdoor  pgtest.Database
	log      string
}

// findKagiSource answers the Kagi repository the e2e builds, next to this one unless MADO_E2E_KAGI_DIR says otherwise.
func findKagiSource(t *testing.T) string {
	t.Helper()
	dir := os.Getenv(kagiSourceEnv)
	if dir == "" {
		dir = "../../../kagi"
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(dir, "conf", "app.conf")); err != nil {
		t.Skipf("the e2e needs the Kagi repository: set %s (%v)", kagiSourceEnv, err)
	}
	return dir
}

// buildKagiWeb builds Kagi's login pages with the repository's own dependencies, into a directory of the test.
func buildKagiWeb(t *testing.T, source string) string {
	t.Helper()
	out := t.TempDir()
	cmd := exec.Command("bun", "node_modules/.bin/vite", "build", "--config", "vite.kumi.config.ts", "--outDir", out, "--emptyOutDir")
	cmd.Dir = filepath.Join(source, "web")
	if raw, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build Kagi's login pages (install web/node_modules of Kagi first): %v\n%s", err, tail(string(raw), 3000))
	}
	return out
}

func startKagi(ctx context.Context, t *testing.T, source string, consoleRedirects []string) *realKagi {
	t.Helper()
	web := buildKagiWeb(t, source)
	broker, err := kafkatest.Start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(broker.Terminate)
	if err = broker.CreateTopics(ctx, 1, "kagi.access.v1", "kagi.key.v1", "kagi.audit.v1"); err != nil {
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
	if err = os.MkdirAll(filepath.Join(dir, "web"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err = os.Symlink(web, filepath.Join(dir, "web", "build")); err != nil {
		t.Fatal(err)
	}
	keysDir := writeKagiKeys(t, dir)

	k := &realKagi{url: fmt.Sprintf("http://localhost:%d", port), platform: ids.NewV7(), casdoor: casdoor, log: filepath.Join(dir, "kagi.log")}
	cmd := exec.Command(binary)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"driverName=postgres",
		"dataSourceName="+buildCasdoorDataSource(t, casdoor.AdminURL),
		"dbName=casdoor_"+suffix,
		"origin="+k.url,
		"OTEL_SDK_DISABLED=true",
		"KEYS_PROVIDER=local",
		"KEYS_LOCAL_DIR="+keysDir,
		"KEYS_SIGNING_RING=kumi-access",
		"KEYS_CIPHER_KEY=kagi-cipher",
		"DATABASE_URL="+kagiDB.AppURL,
		"DATABASE_MIGRATION_URL="+kagiDB.AdminURL,
		"DATABASE_APP_ROLE="+pgtest.AppRole,
		"DATABASE_SCHEMA=kumi",
		"KAFKA_BROKERS="+strings.Join(broker.Seeds, ","),
		"KAGI_PLATFORM_ADMIN_SECRET="+kagiPlatformToken,
		"KAGI_CONSOLE_REDIRECT_URIS="+strings.Join(consoleRedirects, ","),
		"KAGI_MESSAGING_PRIVATE_HOSTS=true",
		"KAGI_BOOTSTRAP_ADMIN_USERNAME="+kagiRootUser,
		"KAGI_BOOTSTRAP_ADMIN_EMAIL=root@example.com",
		"KAGI_BOOTSTRAP_ADMIN_PASSWORD="+kagiRootPassword,
		"AUTH_ISSUER="+k.url,
		"TENANCY_TENANT_ID="+k.platform.String(),
		fmt.Sprintf("ADMIN_ADDR=127.0.0.1:%d", findFreePort(t)),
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

// issueToken waits for Kagi to answer, since the first token is also the sign that it started.
func (k *realKagi) issueToken(t *testing.T, clientID, secret, scope string) string {
	t.Helper()
	deadline := time.Now().Add(2 * time.Minute)
	for {
		resp, err := http.PostForm(k.url+"/api/login/oauth/access_token", url.Values{"grant_type": {"client_credentials"},
			"client_id": {clientID}, "client_secret": {secret}, "scope": {scope}})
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

func (k *realKagi) callAPI(t *testing.T, token, method, path, body string, want int, out any) {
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
	if resp.StatusCode != want {
		t.Fatalf("%s %s = %d, want %d: %s", method, path, resp.StatusCode, want, tail(string(raw), 800))
	}
	if out != nil {
		if err = json.Unmarshal(raw, out); err != nil {
			t.Fatal(err)
		}
	}
}

type kagiPerson struct {
	username string
	password string
	name     string
}

// provisionTenant does what the Kanri does for a new tenant, then gives it a first admin who may use every product
// the console shows.
func (k *realKagi) provisionTenant(t *testing.T, tenant ids.UUID, products []string, admin kagiPerson, scopes []string) {
	t.Helper()
	platformToken := k.issueToken(t, k.platform.String()+".admin", kagiPlatformToken, "kagi:tenants:write")
	productsJSON := toJSON(t, products)
	for version, status := range []string{"provisioning", "active"} {
		body := fmt.Sprintf(`{"status":%q,"products":%s,"version":%d}`, status, productsJSON, version+1)
		k.callAPI(t, platformToken, http.MethodPut, "/v1/tenants/"+tenant.String(), body, http.StatusOK, nil)
	}
	var app struct {
		ClientID     string `json:"client_id"`
		ClientSecret string `json:"client_secret"`
	}
	k.callAPI(t, platformToken, http.MethodPost, "/v1/tenants/"+tenant.String()+"/admin-apps", `{"name":"first admin"}`,
		http.StatusCreated, &app)
	tenantToken := k.issueToken(t, app.ClientID, app.ClientSecret, "kagi:users:write")
	person := toJSON(t, map[string]any{"username": admin.username, "display_name": admin.name,
		"email": admin.username + "@acme.test", "password": admin.password, "profiles": []string{"tenant-admin"}, "scopes": scopes})
	k.callAPI(t, tenantToken, http.MethodPost, "/v1/users", person, http.StatusCreated, nil)
}

// trustConsoleKeys points the tenant's console app at the console's JWKS, the private_key_jwt registration that
// Kagi does not make yet (ADR 24, section 2).
func (k *realKagi) trustConsoleKeys(ctx context.Context, t *testing.T, tenant ids.UUID, jwksURI string) {
	t.Helper()
	clientID := tenant.String() + ".console"
	credentials := toJSON(t, []map[string]string{{"issuer": clientID, "subject": clientID, "jwksUri": jwksURI}})
	update := fmt.Sprintf(`UPDATE application SET federated_credentials = '%s' WHERE client_id = '%s'`, credentials, clientID)
	if err := k.casdoor.Exec(ctx, update); err != nil {
		t.Fatal(err)
	}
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

func findFreePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	addr, ok := l.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatal("not a TCP listener")
	}
	return addr.Port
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
