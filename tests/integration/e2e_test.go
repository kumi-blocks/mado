//go:build integration

package integration

import (
	"context"

	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/chromedp/chromedp"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"
	"github.com/kumi-blocks/libs/kumi-store/go/postgres"

	"github.com/kumi-blocks/mado/internal/console/adapters/contract"
	"github.com/kumi-blocks/mado/internal/console/adapters/kagi"
	sessionspg "github.com/kumi-blocks/mado/internal/console/adapters/postgres"
	"github.com/kumi-blocks/mado/internal/console/adapters/upstream"
	"github.com/kumi-blocks/mado/internal/platform/bootstrap"
	"github.com/kumi-blocks/mado/internal/platform/migrate"
	"github.com/kumi-blocks/mado/internal/platform/pgtx"
	"github.com/kumi-blocks/mado/migrations"
)

var e2eAdminScopes = []string{"kanri:tenant:read", "kura:ledgers:read", "kura:accounts:read", "kura:assets:read",
	"kura:transactions:read", "kura:transactions:write", "kura:balances:read", "kura:statements:read",
	"nagare:subscriptions:read", "nagare:subscriptions:write"}

// TestTheConsoleInABrowserAgainstKagi is the e2e of the console (ADR 24, section 10): the real Kagi, built from its
// repository, signs the customer admin in through its own pages with a password and a TOTP enrolled on the spot; the
// admin manages the team and the apps in the real Kagi through the console, posts a Kura transaction and creates a
// Nagare subscription, and signs out through Kagi. Kura, Nagare and the Kanri contract are stand-ins that check the
// real Kagi's tokens.
func TestTheConsoleInABrowserAgainstKagi(t *testing.T) {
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
	k := startKagi(ctx, t, source, []string{madoURL + "/bff/callback", madoURL + "/"}, madoURL+"/bff/jwks")
	products := startE2EProducts(t, k.url, []string{"kura", "nagare"})

	tenant := ids.NewV7()
	admin := kagiPerson{username: "ana", password: "Acme-" + ids.NewV7().String()[:18], name: "Ana Admin"}
	k.provisionTenant(t, tenant, []string{"kura", "nagare"}, admin, e2eAdminScopes)
	startE2EConsole(ctx, t, listener, madoURL, k, products)

	b := startBrowser(ctx, t)
	console := madoURL + "/t/" + tenant.String()
	var secret string

	t.Run("the admin signs in through Kagi with a second factor", func(t *testing.T) {
		b.open(t, madoURL+"/")
		b.fill(t, "#tenant", tenant.String())
		b.clickButton(t, "Continue")
		b.waitPathPrefix(t, k.url+"/login/")
		b.shot(t, "01-kagi-login")
		b.signInToKagi(t, admin.username, admin.password)
		b.waitPathPrefix(t, "/mfa/setup")
		b.shot(t, "02-kagi-mfa-setup")
		secret = b.setUpMFA(t)
		b.waitPathPrefix(t, console)
		b.waitText(t, "Contracted")
		b.shot(t, "03-console-overview")
		if name := b.readSignedInName(t); name != admin.name {
			t.Fatalf("the console's ID token names the admin %q, want %q", name, admin.name)
		}
	})

	t.Run("the admin manages the team and the apps in Kagi", func(t *testing.T) {
		b.clickLink(t, "Team")
		b.waitText(t, admin.username)
		b.clickButton(t, "Add person")
		b.fill(t, "#username", "bruno")
		b.fill(t, "#display_name", "Bruno")
		b.fill(t, "#email", "bruno@acme.test")
		b.fill(t, "#password", "Bruno-"+ids.NewV7().String()[:18])
		b.clickDialogButton(t, "Create")
		b.run(t, chromedp.WaitVisible(`//td[normalize-space()="bruno"]`, chromedp.BySearch))
		b.shot(t, "04-team")

		b.clickLink(t, "Apps")
		b.clickButton(t, "Create app")
		b.fill(t, "#name", "billing")
		b.clickDialogButton(t, "Create")
		b.waitText(t, "Copy it now: it is shown only once.")
		if appSecret := b.readValue(t, `input[aria-label="Client secret"]`); appSecret == "" {
			t.Fatal("the app's secret was not shown")
		}
		b.shot(t, "05-app-secret")
		b.clickDialogButton(t, "Back")
		b.run(t, chromedp.WaitVisible(`//td[normalize-space()="billing"]`, chromedp.BySearch))
	})

	t.Run("the admin posts a Kura transaction", func(t *testing.T) {
		b.clickLink(t, "Ledgers")
		b.clickLink(t, "Main")
		b.click(t, `//*[@role="tab" and normalize-space()="Transactions"]`)
		if !strings.Contains(b.readText(t), "Signed in with a second factor") {
			b.stepUp(t, "Sign in with a second factor to post", admin.username, admin.password, secret)
			b.waitPathPrefix(t, console+"/ledger/")
			b.click(t, `//*[@role="tab" and normalize-space()="Transactions"]`)
		}
		b.clickButton(t, "New transaction")
		b.fill(t, "#tx-description", "Top up")
		b.pick(t, "leg-0-account", "Cash (@cash)")
		b.pick(t, "leg-0-asset", "BRL")
		b.fill(t, "#leg-0-amount", "10.50")
		b.pick(t, "leg-1-account", "Customer (customer:1)")
		b.pick(t, "leg-1-asset", "BRL")
		b.fill(t, "#leg-1-amount", "10.50")
		b.shot(t, "06-transaction-form")
		b.clickDialogButton(t, "New transaction")
		b.waitPathPrefix(t, console+"/ledger/transactions/")
		b.waitText(t, "Top up")
		b.shot(t, "07-transaction")
		checkPostedTransaction(t, products)
	})

	t.Run("the admin creates a Nagare subscription", func(t *testing.T) {
		b.clickLink(t, "Subscriptions")
		b.clickButton(t, "Create subscription")
		b.fill(t, "#subscription-url", "https://hooks.example.com/kumi")
		b.click(t, `//button[@role="checkbox" and @aria-label="kura.transaction.posted"]`)
		b.clickDialogButton(t, "Create")
		b.waitText(t, "Signing secret")
		if secret := b.readValue(t, `input[aria-label="Signing secret"]`); secret != "whsec_e2e" {
			t.Errorf("secret shown = %q", secret)
		}
		b.shot(t, "08-subscription-secret")
		b.clickDialogButton(t, "Close")
		b.waitText(t, "https://hooks.example.com/kumi")
		if subs := products.readSubscriptions(); len(subs) != 1 || fmt.Sprint(subs[0]["event_types"]) != "[kura.transaction.posted]" {
			t.Errorf("subscriptions = %v", subs)
		}
	})

	t.Run("the admin signs out through Kagi", func(t *testing.T) {
		b.clickButton(t, "Sign out")
		b.waitText(t, "Sign in to the Kumi console")
		if location := b.readLocation(t); !strings.HasPrefix(location, madoURL+"/") || strings.Contains(location, "/t/") {
			t.Errorf("after sign-out the browser is at %s", location)
		}
		b.open(t, console)
		b.waitPathPrefix(t, k.url+"/login/")
		b.shot(t, "09-signed-out")
	})
}

func startE2EConsole(ctx context.Context, t *testing.T, listener net.Listener, origin string, k *realKagi, products *e2eProducts) {
	t.Helper()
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
	keys, _ := keystest.NewKeys(t, "mado-sessions")
	store := sessionspg.NewStore(pgtx.New(pool), keys.Cipher())
	identity := kagi.NewClient(kagi.Config{Issuer: k.url, ClientRing: "mado-client"}, origin, keys.Signer(), clock.System())
	if err = identity.EnsureClientKey(ctx); err != nil {
		t.Fatal(err)
	}
	up, err := upstream.NewClient(map[string]string{"kagi": k.url, "kanri": products.kanri.URL, "kura": products.kura.URL,
		"nagare": products.nagare.URL})
	if err != nil {
		t.Fatal(err)
	}
	console, err := bootstrap.NewConsole(bootstrap.ConsoleDeps{Store: store, Identity: identity, Upstream: up,
		Contract: contract.Config{Source: contract.SourceKanri}, PlatformTenantID: k.platform, PublicOrigin: origin, KagiAPIURL: k.url,
		Clock: clock.System(), Logger: newTestLogger(t)})
	if err != nil {
		t.Fatal(err)
	}
	router, err := console.NewRouter()
	if err != nil {
		t.Fatal(err)
	}
	server := &httptest.Server{Listener: listener, Config: &http.Server{Handler: router}}
	server.Start()
	t.Cleanup(server.Close)
}

func checkPostedTransaction(t *testing.T, products *e2eProducts) {
	t.Helper()
	posted := products.readTransactions()
	if len(posted) != 1 {
		t.Fatalf("transactions = %v", posted)
	}
	legs := fmt.Sprint(posted[0]["entries"])
	if !strings.Contains(legs, "amount:1050") || !strings.Contains(legs, "direction:debit") || !strings.Contains(legs, "direction:credit") {
		t.Errorf("legs = %s", legs)
	}
	if key, _ := posted[0]["idempotency_key"].(string); key == "" {
		t.Error("the transaction went without an Idempotency-Key")
	}
}
