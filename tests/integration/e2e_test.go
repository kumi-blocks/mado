//go:build integration

package integration

import (
	"context"
	"encoding/json"

	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/kb"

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

var e2eAdminScopes = []string{"kura:ledgers:read", "kura:accounts:read", "kura:assets:read",
	"kura:transactions:read", "kura:transactions:write", "kura:transactions:reverse", "kura:balances:read",
	"kura:statements:read",
	"nagare:subscriptions:read", "nagare:subscriptions:write"}

// TestTheConsoleInABrowserAgainstKagi is the e2e of the console (ADR 24, section 10, and ADR 30): the real Kagi,
// built from its repository, signs the customer admin in on the console's own screen through its sign-in API, with
// the temporary password changed at the first sign-in and a TOTP enrolled on the spot; the admin manages the team and
// the apps in the real Kagi through the console, posts a Kura transaction and creates a Nagare subscription, and signs
// out, which revokes the session. The admin then builds a tenant profile in the console's editor and gives it to a
// person, who sees only its pages (ADR 26, part A), and turns the organization's second factor off, after which the
// sign-in asks no code and money asks no step-up (ADR 32). Kura, Nagare and the Kanri contract are stand-ins that
// check the real Kagi's tokens.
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
	k := startKagi(ctx, t, source, madoURL+"/bff/callback", madoURL+"/bff/jwks")
	products := startE2EProducts(t, k.url, []string{"kura", "nagare"})

	tenant := ids.NewV7()
	admin := kagiPerson{username: "ana", name: "Ana Admin"}
	temporary, _ := k.provisionTenant(t, tenant, []string{"kura", "nagare"}, admin, e2eAdminScopes)
	startE2EConsole(ctx, t, listener, madoURL, k, products)

	b := startBrowser(ctx, t)
	password := "Acme-" + ids.NewV7().String()[:18]
	codes := &totpCodes{}
	bruno := kagiPerson{username: "bruno", name: "Bruno"}
	brunoPassword := "Bruno-" + ids.NewV7().String()[:18]

	t.Run("the admin changes the temporary password and enrolls the second factor on the console's screen", func(t *testing.T) {
		b.open(t, madoURL+"/")
		b.waitPathPrefix(t, madoURL+"/sign-in")
		b.shot(t, "01-console-sign-in")
		b.fill(t, "#email", admin.readEmail())
		b.clickButton(t, "Continue")
		b.fill(t, "#password", temporary)
		b.clickButton(t, "Sign in")
		b.fill(t, "#new-password", password)
		b.fill(t, "#confirm-password", password)
		b.shot(t, "02-password-change")
		b.clickButton(t, "Change password")
		b.clickButton(t, "Show the QR code")
		codes.secret = b.readValue(t, `input[aria-label="Setup key"]`)
		b.shot(t, "03-mfa-setup")
		b.fill(t, "#passcode", codes.readFresh(t))
		b.clickButton(t, "Verify")
		b.waitText(t, "Save your recovery codes")
		b.shot(t, "04-recovery-codes")
		b.clickButton(t, "Continue to the console")
		b.waitText(t, "Contracted")
		b.shot(t, "05-console-overview")
		if location := b.readLocation(t); location != madoURL+"/" {
			t.Errorf("after the sign-in the browser is at %s", location)
		}
		if name := b.readSignedInName(t); name != admin.name {
			t.Fatalf("the console's ID token names the admin %q, want %q", name, admin.name)
		}
	})

	t.Run("the admin manages the team and the apps in Kagi", func(t *testing.T) {
		b.clickLink(t, "Team")
		b.waitText(t, admin.username)
		b.clickButton(t, "Add person")
		b.fill(t, "#username", bruno.username)
		b.fill(t, "#display_name", bruno.name)
		b.fill(t, "#email", bruno.readEmail())
		b.fill(t, "#password", brunoPassword)
		b.clickDialogButton(t, "Add person")
		b.run(t, chromedp.WaitVisible(`//td[normalize-space()="bruno"]`, chromedp.BySearch))
		b.shot(t, "06-team")

		b.clickLink(t, "Apps")
		b.clickButton(t, "Create app")
		b.fill(t, "#name", "billing")
		b.clickDialogButton(t, "Create app")
		b.waitText(t, "Copy it now: it is shown only once.")
		if appSecret := b.readValue(t, `input[aria-label="Client secret"]`); appSecret == "" {
			t.Fatal("the app's secret was not shown")
		}
		b.shot(t, "07-app-secret")
		b.clickDialogButton(t, "Close")
		b.run(t, chromedp.WaitVisible(`//td[normalize-space()="billing"]`, chromedp.BySearch))
	})

	t.Run("the admin posts a Kura transaction", func(t *testing.T) {
		b.clickLink(t, "Ledgers")
		b.clickLink(t, "Main")
		b.click(t, `//*[@role="tab" and normalize-space()="Transactions"]`)
		if !strings.Contains(b.readText(t), "Signed in with a second factor") {
			b.clickButton(t, "Sign in with a second factor to post")
			b.signIn(t, admin.readEmail(), password, codes)
			b.waitPathPrefix(t, madoURL+"/ledger/")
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
		b.shot(t, "08-transaction-form")
		b.clickDialogButton(t, "New transaction")
		b.waitPathPrefix(t, madoURL+"/ledger/transactions/")
		b.waitText(t, "Top up")
		b.shot(t, "09-transaction")
		checkPostedTransaction(t, products)
	})

	t.Run("the admin reverses the transaction", func(t *testing.T) {
		checkReversal(t, b, madoURL, products)
	})

	t.Run("the admin adds a Nagare webhook", func(t *testing.T) {
		b.clickLink(t, "Webhooks")
		b.clickButton(t, "Add webhook")
		b.fill(t, "#subscription-url", "https://hooks.example.com/kumi")
		b.click(t, `//button[@role="checkbox" and @aria-label="kura.transaction.posted"]`)
		b.clickDialogButton(t, "Add webhook")
		b.waitText(t, "Signing secret")
		if secret := b.readValue(t, `input[aria-label="Signing secret"]`); secret != "whsec_e2e" {
			t.Errorf("secret shown = %q", secret)
		}
		b.shot(t, "10-subscription-secret")
		b.clickDialogButton(t, "Close")
		b.waitText(t, "https://hooks.example.com/kumi")
		if subs := products.readSubscriptions(); len(subs) != 1 || fmt.Sprint(subs[0]["event_types"]) != "[kura.transaction.posted]" {
			t.Errorf("subscriptions = %v", subs)
		}
	})

	t.Run("the admin uploads the organization's logo in Settings > Brand and the sidebar shows it", func(t *testing.T) {
		checkBrandLogo(t, b)
	})

	t.Run("the admin claims the organization's email domain in Settings > Security and gets its TXT record", func(t *testing.T) {
		checkEmailDomain(t, b)
	})

	t.Run("the admin builds a tenant profile in the editor and gives it to a person", func(t *testing.T) {
		b.clickLink(t, "Profiles")
		b.waitText(t, "tenant-admin")
		b.clickLink(t, "New profile")
		b.fill(t, "#profile-name", "ledger-readers")
		b.click(t, `//button[@role="checkbox" and @aria-label="kura:ledgers:read"]`)
		b.waitText(t, "Ledgers")
		b.shot(t, "11-profile-editor")
		b.clickButton(t, "Create")
		b.waitPathPrefix(t, madoURL+"/org/profiles/ledger-readers")
		checkProfileWithoutBaseline(t, b)

		b.clickLink(t, "Team")
		b.clickLink(t, bruno.username)
		b.click(t, `//*[@id="profiles"]`)
		b.click(t, `//*[@role="option" and contains(normalize-space(), "ledger-readers")]`)
		b.run(t, chromedp.KeyEvent(kb.Escape))
		b.clickButton(t, "Save")
		b.waitText(t, "kura:ledgers:read")
		b.shot(t, "12-person-with-profile")
	})

	t.Run("the admin signs out and the session is gone", func(t *testing.T) {
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
		if location := b.readLocation(t); location != madoURL+"/sign-in" {
			t.Errorf("after sign-out the browser is at %s", location)
		}
		b.open(t, madoURL+"/ledger")
		b.waitPathPrefix(t, madoURL+"/sign-in?return_to=")
		b.shot(t, "11-signed-out")
	})

	t.Run("the person with the tenant profile sees only its pages", func(t *testing.T) {
		checkProfileMenu(t, b, madoURL, bruno, brunoPassword)
	})

	t.Run("the admin signs in again with the password and the code", func(t *testing.T) {
		b.signIn(t, admin.readEmail(), password, codes)
		b.waitPathPrefix(t, madoURL+"/ledger")
		b.waitText(t, "Main")
	})

	t.Run("with the second factor off the sign-in asks no code and money asks no step-up", func(t *testing.T) {
		checkSecondFactorOff(t, b, madoURL, admin.readEmail(), password, products)
	})

	t.Run("the platform operator creates a plan and publishes its first version", func(t *testing.T) {
		b.signOut(t)
		b.waitText(t, "Sign in to the Kumi console")
		signInOperator(t, b)
		checkPlanVersion(t, b, madoURL, products)
	})
}

// TestTheConsoleInABrowserResetsAForgottenPassword is the password recovery of ADR 30 phase B against the real Kagi:
// signed out, the admin asks for the link on the sign-in screen, Kagi emails it to an SMTP test server, the admin
// sets a new password on the console's reset page, the old password stops and the new one signs in.
func TestTheConsoleInABrowserResetsAForgottenPassword(t *testing.T) {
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
	admin := kagiPerson{username: "carla", name: "Carla Admin"}
	temporary, _ := k.provisionTenant(t, ids.NewV7(), []string{"kura"}, admin, e2eAdminScopes)
	startE2EConsole(ctx, t, listener, madoURL, k, products)
	b := startBrowser(ctx, t)
	password := "Acme-" + ids.NewV7().String()[:18]
	codes := &totpCodes{}

	b.open(t, madoURL+"/")
	b.waitPathPrefix(t, madoURL+"/sign-in")
	b.fill(t, "#email", admin.readEmail())
	b.clickButton(t, "Continue")
	b.fill(t, "#password", temporary)
	b.clickButton(t, "Sign in")
	b.fill(t, "#new-password", password)
	b.fill(t, "#confirm-password", password)
	b.clickButton(t, "Change password")
	b.clickButton(t, "Show the QR code")
	codes.secret = b.readValue(t, `input[aria-label="Setup key"]`)
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.clickButton(t, "Continue to the console")
	b.waitText(t, "Contracted")
	b.signOut(t)
	b.waitText(t, "Sign in to the Kumi console")

	old := password
	password = "Reset-" + ids.NewV7().String()[:18]
	b.fill(t, "#email", admin.readEmail())
	b.clickButton(t, "Continue")
	b.clickButton(t, "Forgot your password?")
	b.shot(t, "20-forgot-password")
	b.clickButton(t, "Email me the link")
	b.waitText(t, "Check your email")
	b.shot(t, "21-reset-link-sent")
	b.open(t, k.readResetLink(t, admin.readEmail(), madoURL))
	b.waitText(t, "Choose a new password")
	if location := b.readLocation(t); location != madoURL+"/reset-password" {
		t.Errorf("the token stayed in the address: %s", location)
	}
	b.fill(t, "#new-password", password)
	b.fill(t, "#confirm-password", password)
	b.shot(t, "22-reset-password")
	b.clickButton(t, "Set the new password")
	b.waitText(t, "Your new password is set. Sign in with it.")
	b.clickButton(t, "Go to the sign-in")
	b.waitPathPrefix(t, madoURL+"/sign-in")

	b.fill(t, "#email", admin.readEmail())
	b.clickButton(t, "Continue")
	b.fill(t, "#password", old)
	b.clickButton(t, "Sign in")
	b.waitText(t, "Check the email and the password and try again.")
	b.fill(t, "#password", password)
	b.clickButton(t, "Sign in")
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.waitText(t, "Contracted")
	if name := b.readSignedInName(t); name != admin.name {
		t.Fatalf("signed in as %q after the reset, want %q", name, admin.name)
	}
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
		Contract: contract.Config{Source: contract.SourceKanri}, PlatformTenantID: k.platform, PublicOrigin: origin,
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

// checkProfileMenu signs in, for the first time, the person who has only the ledger-readers profile: a password
// change when Kagi asks one, the second factor enrolled, and then a menu with the ledgers alone.
func checkProfileMenu(t *testing.T, b *e2eBrowser, madoURL string, person kagiPerson, password string) {
	t.Helper()
	codes := &totpCodes{}
	b.fill(t, "#email", person.readEmail())
	b.clickButton(t, "Continue")
	b.fill(t, "#password", password)
	b.clickButton(t, "Sign in")
	b.run(t, chromedp.WaitVisible(`//*[@id="new-password"] | //button[normalize-space()="Show the QR code"]`, chromedp.BySearch))
	if strings.Contains(b.readText(t), "Change password") {
		password = "Changed-" + ids.NewV7().String()[:18]
		b.fill(t, "#new-password", password)
		b.fill(t, "#confirm-password", password)
		b.clickButton(t, "Change password")
	}
	b.clickButton(t, "Show the QR code")
	codes.secret = b.readValue(t, `input[aria-label="Setup key"]`)
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.clickButton(t, "Continue to the console")
	b.waitPathPrefix(t, madoURL+"/ledger")
	b.waitText(t, "Main")
	menu := b.readMenu(t)
	if !slices.Contains(menu, "Ledgers") || slices.Contains(menu, "Team") || slices.Contains(menu, "Webhooks") ||
		slices.Contains(menu, "Profiles") {
		t.Errorf("the menu of the ledger-readers profile = %v; /bff/me = %s", menu, b.readMe(t))
	}
	var me struct {
		Scopes []string `json:"scopes"`
	}
	if raw := b.readMe(t); json.Unmarshal([]byte(raw), &me) != nil || !slices.Contains(me.Scopes, "kanri:tenant:read") {
		t.Errorf("the person does not hold the baseline the contract is read with: %s", raw)
	}
	b.shot(t, "13-profile-menu")
	b.signOut(t)
	b.waitText(t, "Sign in to the Kumi console")
	b.open(t, madoURL+"/ledger")
	b.waitPathPrefix(t, madoURL+"/sign-in?return_to=")
}

// checkSecondFactorOff turns the organization's second factor off in the Security section of the settings, signs in
// again with the password alone and posts a transaction with no step-up (ADR 32).
func checkSecondFactorOff(t *testing.T, b *e2eBrowser, madoURL, email, password string, products *e2eProducts) {
	t.Helper()
	b.clickButton(t, "Settings")
	b.clickDialogButton(t, "Security")
	b.waitPathPrefix(t, "?settings=security")
	b.waitText(t, "Required for everyone")
	b.clickDialogButton(t, "Turn off the second factor")
	b.click(t, `//*[@role="alertdialog"]//button[normalize-space()="Turn off the second factor"]`)
	b.waitText(t, "Off for the organization")
	b.shot(t, "14-second-factor-off")
	b.clickDialogButton(t, "Close")
	b.signOut(t)
	b.waitText(t, "Sign in to the Kumi console")

	b.fill(t, "#email", email)
	b.clickButton(t, "Continue")
	b.fill(t, "#password", password)
	b.clickButton(t, "Sign in")
	b.waitText(t, "The organization signs in without a second factor")
	b.clickLink(t, "Ledgers")
	b.clickLink(t, "Main")
	b.click(t, `//*[@role="tab" and normalize-space()="Transactions"]`)
	b.clickButton(t, "New transaction")
	b.fill(t, "#tx-description", "Without a code")
	b.pick(t, "leg-0-account", "Cash (@cash)")
	b.pick(t, "leg-0-asset", "BRL")
	b.fill(t, "#leg-0-amount", "2.00")
	b.pick(t, "leg-1-account", "Customer (customer:1)")
	b.pick(t, "leg-1-asset", "BRL")
	b.fill(t, "#leg-1-amount", "2.00")
	b.clickDialogButton(t, "New transaction")
	b.waitPathPrefix(t, madoURL+"/ledger/transactions/")
	b.waitText(t, "Without a code")
	b.shot(t, "15-transaction-without-code")
	if posted := products.readTransactions(); len(posted) != 3 {
		t.Errorf("transactions = %v", posted)
	}
}

// checkProfileWithoutBaseline reads the profile back from Kagi: the editor sends only what was picked, and the person
// reads the contract with the baseline Kagi gives everyone.
func checkProfileWithoutBaseline(t *testing.T, b *e2eBrowser) {
	t.Helper()
	var profile struct {
		Scopes []string `json:"scopes"`
	}
	raw := b.fetchText(t, "/api/kagi/v1/profiles/ledger-readers")
	if err := json.Unmarshal([]byte(raw), &profile); err != nil || !slices.Equal(profile.Scopes, []string{"kura:ledgers:read"}) {
		t.Errorf("the profile Kagi keeps = %s", raw)
	}
}

// checkBrandLogo uploads a logo in Settings > Brand: the real Kagi sanitizes it into MinIO, and the sidebar's seal
// loads it through the console's proxy, under the console's own img-src (ADR 33, decision 4).
func checkBrandLogo(t *testing.T, b *e2eBrowser) {
	t.Helper()
	b.clickButton(t, "Settings")
	b.clickDialogButton(t, "Brand")
	b.waitText(t, "Logo for a light background")
	if seal := b.readSeal(t); seal != "" {
		t.Fatalf("the seal shows a logo before the upload: %s", seal)
	}
	choose := `(async () => {
		const canvas = document.createElement("canvas");
		canvas.width = 96;
		canvas.height = 96;
		const g = canvas.getContext("2d");
		g.fillStyle = "#0f766e";
		g.fillRect(0, 0, 96, 96);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		const input = document.getElementById("brand-logo-light");
		const files = new DataTransfer();
		files.items.add(new File([blob], "acme.png", {type: "image/png"}));
		input.files = files.files;
		input.dispatchEvent(new Event("change", {bubbles: true}));
		return true;
	})()`
	var chosen bool
	b.run(t, chromedp.Evaluate(choose, &chosen, func(p *runtime.EvaluateParams) *runtime.EvaluateParams { return p.WithAwaitPromise(true) }))
	b.clickDialogButton(t, "Upload")
	b.waitText(t, "96×96 pixels")
	var seal string
	b.run(t, chromedp.Poll(`(() => {
		const img = document.querySelector('[data-testid="brand-logo"]');
		return img && img.complete && img.naturalWidth === 96 ? img.getAttribute("src") : null;
	})()`, &seal, chromedp.WithPollingInterval(200*time.Millisecond)))
	if !strings.HasPrefix(seal, "/api/kagi/v1/branding/logo/light?v=") {
		t.Fatalf("the seal loads %q", seal)
	}
	b.shot(t, "10b-brand-logo")
	b.clickDialogButton(t, "Close")
}

// checkEmailDomain claims a domain in Settings > Security > Domains: the real Kagi answers the TXT record to
// publish, and "Verify now" reads a DNS that does not have it (ADR 34, point 6).
func checkEmailDomain(t *testing.T, b *e2eBrowser) {
	t.Helper()
	b.clickButton(t, "Settings")
	b.clickDialogButton(t, "Security")
	b.click(t, `//*[@role="tab" and normalize-space()="Domains"]`)
	b.waitText(t, "No domain yet")
	b.clickDialogButton(t, "Add domain")
	b.fill(t, "#domain-name", "Acme.test")
	b.click(t, `(//*[@role="dialog"])[last()]//button[normalize-space()="Add domain"]`)
	b.waitText(t, "_kumi-challenge.acme.test")
	b.waitText(t, "Pending")
	var value string
	b.run(t, chromedp.Evaluate(`[...document.querySelectorAll("dd span.font-mono")].map((e) => e.textContent).find((v) => v.startsWith("kumi-verify=")) ?? ""`, &value))
	if len(value) != len("kumi-verify=")+32 {
		t.Fatalf("the TXT value shown = %q", value)
	}
	b.clickDialogButton(t, "Verify now")
	b.waitText(t, "The TXT record is not in the domain's DNS yet")
	b.shot(t, "10c-email-domain")
	b.clickDialogButton(t, "Close")
}

// readSeal is the src of the logo in the sidebar's seal, empty while it shows the initials.
func (b *e2eBrowser) readSeal(t *testing.T) string {
	t.Helper()
	var src string
	b.run(t, chromedp.Evaluate(`document.querySelector('[data-testid="brand-logo"]')?.getAttribute("src") ?? ""`, &src))
	return src
}
