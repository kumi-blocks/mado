//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"
	"github.com/kumi-blocks/libs/kumi-store/go/postgres"

	"github.com/kumi-blocks/mado/internal/console/adapters/contract"
	"github.com/kumi-blocks/mado/internal/console/adapters/kagi"
	sessionspg "github.com/kumi-blocks/mado/internal/console/adapters/postgres"
	"github.com/kumi-blocks/mado/internal/console/adapters/upstream"
	"github.com/kumi-blocks/mado/internal/console/httpapi"
	"github.com/kumi-blocks/mado/internal/platform/bootstrap"
	"github.com/kumi-blocks/mado/internal/platform/migrate"
	"github.com/kumi-blocks/mado/internal/platform/pgtx"
	"github.com/kumi-blocks/mado/migrations"
)

type harness struct {
	t        *testing.T
	kagi     *fakeKagi
	mado     *httptest.Server
	store    *sessionspg.Store
	platform ids.UUID
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	ctx := context.Background()
	db, err := postgresServer.CreateDatabase(ctx, "mado_"+strings.ReplaceAll(ids.NewV7().String(), "-", ""))
	if err != nil {
		t.Fatal(err)
	}
	migrator, err := migrate.New(db.AdminURL, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrator.Up(ctx); err != nil {
		t.Fatal(err)
	}
	pool, err := postgres.NewPool(ctx, postgres.Config{URL: db.AdminURL, MaxConns: 10})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	k, _ := keystest.NewKeys(t, "mado-sessions")
	h := &harness{t: t, kagi: startFakeKagi(t), platform: ids.NewV7(), store: sessionspg.NewStore(pgtx.New(pool), k.Cipher())}
	var router http.Handler
	h.mado = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { router.ServeHTTP(w, r) }))
	t.Cleanup(h.mado.Close)
	h.kagi.madoJWKS = h.mado.URL + "/bff/jwks"
	h.kagi.platform = h.platform
	var product *httptest.Server
	product = httptest.NewServer(newFakeProduct(t, func() string { return product.URL }))
	t.Cleanup(product.Close)
	identity := kagi.NewClient(kagi.Config{Issuer: h.kagi.URL(), ClientRing: "mado-client"}, h.mado.URL, k.Signer(), clock.System())
	if err = identity.EnsureClientKey(ctx); err != nil {
		t.Fatal(err)
	}
	up, err := upstream.NewClient(map[string]string{"kagi": h.kagi.URL(), "kanri": product.URL, "kura": product.URL, "nagare": product.URL})
	if err != nil {
		t.Fatal(err)
	}
	console, err := bootstrap.NewConsole(bootstrap.ConsoleDeps{Store: h.store, Identity: identity, Upstream: up,
		Contract: contract.Config{Source: contract.SourceKanri}, PlatformTenantID: h.platform, PublicOrigin: h.mado.URL, KagiAPIURL: h.kagi.server.URL,
		Clock: clock.System(), Logger: newTestLogger(t)})
	if err != nil {
		t.Fatal(err)
	}
	if router, err = console.NewRouter(); err != nil {
		t.Fatal(err)
	}
	return h
}

// browser keeps cookies by hand, since httptest serves http and the console's cookies are Secure.
type browser struct {
	h       *harness
	cookies map[string]string
	csrf    string
}

func (h *harness) newBrowser() *browser { return &browser{h: h, cookies: map[string]string{}} }

var noRedirects = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (b *browser) send(req *http.Request) *http.Response {
	b.h.t.Helper()
	for name, value := range b.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	resp, err := noRedirects.Do(req)
	if err != nil {
		b.h.t.Fatal(err)
	}
	for _, c := range resp.Cookies() {
		if c.MaxAge < 0 || c.Value == "" {
			delete(b.cookies, c.Name)
		} else {
			b.cookies[c.Name] = c.Value
		}
	}
	return resp
}

func (b *browser) get(target string) *http.Response {
	b.h.t.Helper()
	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		b.h.t.Fatal(err)
	}
	if strings.HasPrefix(target, b.h.kagi.URL()) {
		return b.sendWithout(req)
	}
	return b.send(req)
}

// sendWithout goes to Kagi, which never sees the console's cookies.
func (b *browser) sendWithout(req *http.Request) *http.Response {
	b.h.t.Helper()
	resp, err := noRedirects.Do(req)
	if err != nil {
		b.h.t.Fatal(err)
	}
	return resp
}

// login walks /bff/login → Kagi → /bff/callback and answers where the console sent the browser last.
func (b *browser) login(query string) string {
	b.h.t.Helper()
	authorize := b.visit(b.h.mado.URL + "/bff/login?" + query)
	callback := b.visit(authorize)
	return b.visit(callback)
}

// visit gets target and answers where it redirects.
func (b *browser) visit(target string) string {
	b.h.t.Helper()
	resp := b.get(target)
	defer func() { _ = resp.Body.Close() }()
	return b.follow(resp)
}

func (b *browser) follow(resp *http.Response) string {
	b.h.t.Helper()
	if resp.StatusCode != http.StatusFound {
		body, _ := io.ReadAll(resp.Body)
		b.h.t.Fatalf("%s answered %d: %s", resp.Request.URL, resp.StatusCode, body)
	}
	location := resp.Header.Get("Location")
	if strings.HasPrefix(location, "/") {
		return b.h.mado.URL + location
	}
	return location
}

func (b *browser) readMe() (httpapi.MeBody, int) {
	b.h.t.Helper()
	resp := b.get(b.h.mado.URL + "/bff/me")
	defer func() { _ = resp.Body.Close() }()
	var me httpapi.MeBody
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&me); err != nil {
			b.h.t.Fatal(err)
		}
		b.csrf = me.CSRFToken
	}
	return me, resp.StatusCode
}

type call struct {
	method, path, body string
	header             map[string]string
	noCSRF             bool
}

func (b *browser) call(c call) (int, map[string]any, http.Header) {
	b.h.t.Helper()
	req, err := http.NewRequest(c.method, b.h.mado.URL+c.path, strings.NewReader(c.body))
	if err != nil {
		b.h.t.Fatal(err)
	}
	if c.body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if !c.noCSRF {
		req.Header.Set("Origin", b.h.mado.URL)
		req.Header.Set(httpapi.CSRFHeader, b.csrf)
	}
	for k, v := range c.header {
		req.Header.Set(k, v)
	}
	resp := b.send(req)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return resp.StatusCode, body, resp.Header
}

func readQuery(t *testing.T, raw string) url.Values {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u.Query()
}
