//go:build integration

package integration

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/input"
	"github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/cdproto/target"
	"github.com/chromedp/chromedp"
	"github.com/moby/moby/api/types/container"
	"github.com/pquerna/otp/totp"
	"github.com/testcontainers/testcontainers-go"
)

const (
	browserImage   = "chromedp/headless-shell@sha256:4e0b5aa7371da0f37d5aec4287254ee074753ad220a25206332a11459ae2e0b0"
	pageTimeout    = 45 * time.Second
	clickTimeout   = 30 * time.Second
	captureTimeout = 15 * time.Second
	screenshotsEnv = "MADO_E2E_SCREENSHOTS"
)

// e2eBrowser is Chromium in a container on the host's network, so the console and Kagi are both on localhost, a
// secure context where the console's __Host- cookie works over http.
type e2eBrowser struct {
	ctx        context.Context
	shots      string
	mu         sync.Mutex
	exceptions []string
}

func (b *e2eBrowser) recordException(event any) {
	if thrown, ok := event.(*runtime.EventExceptionThrown); ok {
		b.mu.Lock()
		defer b.mu.Unlock()
		b.exceptions = append(b.exceptions, thrown.ExceptionDetails.Error())
	}
}

func startBrowser(ctx context.Context, t *testing.T) *e2eBrowser {
	t.Helper()
	port := findFreePort(t)
	c, err := testcontainers.GenericContainer(ctx, testcontainers.GenericContainerRequest{
		ContainerRequest: testcontainers.ContainerRequest{
			Image:      browserImage,
			Entrypoint: []string{"/headless-shell/headless-shell"},
			Cmd: []string{"--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--remote-debugging-address=127.0.0.1",
				fmt.Sprintf("--remote-debugging-port=%d", port)},
			HostConfigModifier: func(hc *container.HostConfig) { hc.NetworkMode = "host" },
		},
		Started: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = testcontainers.TerminateContainer(c) })
	endpoint := fmt.Sprintf("http://127.0.0.1:%d", port)
	waitForDevTools(t, endpoint)
	allocCtx, cancelAlloc := chromedp.NewRemoteAllocator(ctx, endpoint)
	t.Cleanup(cancelAlloc)
	browserCtx, cancelBrowser := chromedp.NewContext(allocCtx)
	t.Cleanup(cancelBrowser)
	b := &e2eBrowser{ctx: browserCtx, shots: os.Getenv(screenshotsEnv)}
	chromedp.ListenTarget(browserCtx, b.recordException)
	if err = chromedp.Run(browserCtx, chromedp.EmulateViewport(1280, 900)); err != nil {
		t.Fatal(err)
	}
	return b
}

func waitForDevTools(t *testing.T, endpoint string) {
	t.Helper()
	deadline := time.Now().Add(time.Minute)
	for {
		resp, err := http.Get(endpoint + "/json/version")
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("the browser never answered at %s: %v", endpoint, err)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

func (b *e2eBrowser) run(t *testing.T, actions ...chromedp.Action) {
	t.Helper()
	ctx, cancel := context.WithTimeout(b.ctx, pageTimeout)
	defer cancel()
	if err := chromedp.Run(ctx, actions...); err != nil {
		page := b.readRedacted()
		t.Fatalf("%v at %s:\n%s", err, page.Location, tail(page.Text, 1500))
	}
}

// step runs one step of the walk. Each step goes on from where the last one left the browser, so the first that fails
// ends the test, with the page it stopped at saved.
func (b *e2eBrowser) step(t *testing.T, name string, walk func(t *testing.T)) {
	t.Helper()
	passed := t.Run(name, func(t *testing.T) {
		defer func() {
			if t.Failed() {
				b.saveFailure(t)
			}
		}()
		walk(t)
	})
	if !passed {
		t.FailNow()
	}
}

// saveFailure keeps the screenshot and the HTML of the page the step failed at, without its secrets.
func (b *e2eBrowser) saveFailure(t *testing.T) {
	t.Helper()
	b.mu.Lock()
	t.Logf("exceptions of the page: %q", b.exceptions)
	b.mu.Unlock()
	if b.shots == "" {
		return
	}
	name := "failure-" + strings.NewReplacer("/", "-", ">", "").Replace(t.Name())
	b.capture(t, name, func(png *[]byte) chromedp.Action { return chromedp.FullScreenshot(png, 100) })
	if html := b.readRedacted().HTML; html != "" {
		writeTestFile(t, filepath.Join(b.shots, name+".html"), []byte(html))
	}
}

type redactedPage struct {
	Location string `json:"location"`
	Text     string `json:"text"`
	HTML     string `json:"html"`
}

// secretsCSS hides what a screenshot must not show, since CI publishes the ones of a failure: passwords, one-time
// secrets, codes, the TOTP seed and its QR code.
const secretsCSS = `input[type="password"], input[readonly], #passcode, #recovery-code, [data-slot="input-otp-slot"],
	ol[aria-label="Recovery codes"], svg:has(> title) { visibility: hidden !important; }`

// readRedacted answers the page without the query and fragment of its address and without the secrets secretsCSS hides.
func (b *e2eBrowser) readRedacted() redactedPage {
	ctx, cancel := context.WithTimeout(b.ctx, captureTimeout)
	defer cancel()
	var page redactedPage
	_ = chromedp.Run(ctx, chromedp.Evaluate(`(() => {
		const inputs = [...document.querySelectorAll('input[type="password"], input[readonly], #passcode, #recovery-code')];
		const codes = [...document.querySelectorAll('ol[aria-label="Recovery codes"] li')];
		const secrets = [...inputs.map((e) => e.value), ...codes.map((e) => e.textContent)].filter((s) => s.length > 3);
		const redact = (s) => secrets.reduce((left, secret) => left.replaceAll(secret, "[redacted]"), s);
		const copy = document.documentElement.cloneNode(true);
		copy.querySelectorAll('script, svg:has(> title), [data-slot="input-otp-slot"]').forEach((e) => e.remove());
		copy.querySelectorAll("input").forEach((e) => e.removeAttribute("value"));
		return {location: location.origin + location.pathname, text: redact(document.body?.innerText ?? ""), html: redact(copy.outerHTML)};
	})()`, &page))
	return page
}

func (b *e2eBrowser) open(t *testing.T, target string) {
	t.Helper()
	b.run(t, chromedp.Navigate(target))
}

// shot captures what the window shows. A capture of the whole page lays it out without its scrollbar, which moves the
// next thing to click in the middle of the click, so only a failure, with nothing left to click, takes one.
func (b *e2eBrowser) shot(t *testing.T, name string) {
	t.Helper()
	b.capture(t, name, func(png *[]byte) chromedp.Action { return chromedp.CaptureScreenshot(png) })
}

func (b *e2eBrowser) capture(t *testing.T, name string, take func(png *[]byte) chromedp.Action) {
	t.Helper()
	if b.shots == "" {
		return
	}
	ctx, cancel := context.WithTimeout(b.ctx, captureTimeout)
	defer cancel()
	hide := fmt.Sprintf(`{
		const style = document.createElement("style");
		style.id = "e2e-secrets";
		style.textContent = %q;
		document.head.append(style);
	}`, secretsCSS)
	var png []byte
	if err := chromedp.Run(ctx, chromedp.Evaluate(hide, nil), take(&png),
		chromedp.Evaluate(`document.getElementById("e2e-secrets")?.remove()`, nil)); err != nil {
		t.Logf("screenshot %s: %v", name, err)
		return
	}
	writeTestFile(t, filepath.Join(b.shots, name+".png"), png)
}

// signIn walks the console's own sign-in for a person who already enrolled the TOTP: the email, the password and a
// fresh code. The email is already there when the console asked for the second factor again.
func (b *e2eBrowser) signIn(t *testing.T, email, password string, codes *totpCodes) {
	t.Helper()
	b.openMFA(t, email, password)
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
}

// openMFA walks the sign-in up to the step of the code.
func (b *e2eBrowser) openMFA(t *testing.T, email, password string) {
	t.Helper()
	b.fill(t, "#email", email)
	b.clickButton(t, "Continue")
	b.fill(t, "#password", password)
	b.clickButton(t, "Sign in")
}

// readMe answers the scopes and operations /bff/me lists, to explain a menu.
func (b *e2eBrowser) readMe(t *testing.T) string {
	t.Helper()
	return b.fetchText(t, "/bff/me")
}

// fetchText answers the body of a GET the page sends with its session.
func (b *e2eBrowser) fetchText(t *testing.T, path string) string {
	t.Helper()
	var text string
	b.run(t, chromedp.Evaluate(fmt.Sprintf(`fetch(%q).then((r) => r.text())`, path), &text,
		func(p *runtime.EvaluateParams) *runtime.EvaluateParams { return p.WithAwaitPromise(true) }))
	return text
}

// callKagi posts a write of the signed-in person to Kagi through the console, and answers the body.
func (b *e2eBrowser) callKagi(t *testing.T, path string, body any, want int) string {
	t.Helper()
	var answer struct {
		Status int    `json:"status"`
		Text   string `json:"text"`
	}
	b.run(t, chromedp.Evaluate(fmt.Sprintf(`(async () => {
		const me = await (await fetch("/bff/me")).json();
		const headers = {"Content-Type": "application/json", "X-Mado-CSRF": me.csrf_token, "Idempotency-Key": crypto.randomUUID()};
		const body = %s;
		const r = await fetch(%q, {method: "POST", headers, body: body === null ? undefined : JSON.stringify(body)});
		return {status: r.status, text: await r.text()};
	})()`, toJSON(t, body), "/api/kagi"+path), &answer,
		func(p *runtime.EvaluateParams) *runtime.EvaluateParams { return p.WithAwaitPromise(true) }))
	if answer.Status != want {
		t.Fatalf("POST %s = %d, want %d: %s", path, answer.Status, want, tail(answer.Text, 800))
	}
	return answer.Text
}

// readMenu answers the labels of the console's main menu, which leaves the settings out.
func (b *e2eBrowser) readMenu(t *testing.T) []string {
	t.Helper()
	var labels []string
	b.run(t, chromedp.Evaluate(`[...document.querySelectorAll('nav[aria-label="Main"] a')].map((a) => a.innerText.trim())`, &labels))
	return labels
}

// signOut signs out from the person's menu at the foot of the sidebar and waits for the sign-in.
func (b *e2eBrowser) signOut(t *testing.T) {
	t.Helper()
	b.click(t, `//*[@data-testid="user-menu"]`)
	b.click(t, `//*[@role="menuitem" and normalize-space()="Sign out"]`)
}

func (b *e2eBrowser) readText(t *testing.T) string {
	t.Helper()
	var text string
	b.run(t, chromedp.Evaluate(`document.body ? document.body.innerText : ""`, &text))
	return text
}

// readSignedInName answers the name /bff/me read from Kagi's ID token, the name claim of the console app (ADR 27).
func (b *e2eBrowser) readSignedInName(t *testing.T) string {
	t.Helper()
	var name string
	b.run(t, chromedp.Evaluate(`fetch("/bff/me").then((r) => r.json()).then((me) => me.user.name)`, &name,
		func(p *runtime.EvaluateParams) *runtime.EvaluateParams { return p.WithAwaitPromise(true) }))
	return name
}

// readLocation asks the browser, and not the document: a document that a navigation is replacing answers "Inspected
// target navigated or closed", and waitPathPrefix asks in the middle of navigations.
func (b *e2eBrowser) readLocation(t *testing.T) string {
	t.Helper()
	var location string
	b.run(t, chromedp.ActionFunc(func(ctx context.Context) error {
		c := chromedp.FromContext(ctx)
		info, err := target.GetTargetInfo().WithTargetID(c.Target.TargetID).Do(cdp.WithExecutor(ctx, c.Browser))
		if err != nil {
			return err
		}
		location = info.URL
		return nil
	}))
	return location
}

// waitText waits until the page shows the text.
func (b *e2eBrowser) waitText(t *testing.T, text string) {
	t.Helper()
	b.run(t, chromedp.WaitVisible(fmt.Sprintf(`//*[contains(normalize-space(.), %q) and not(*[contains(normalize-space(.), %q)])]`, text, text), chromedp.BySearch))
}

func (b *e2eBrowser) waitPathPrefix(t *testing.T, prefix string) {
	t.Helper()
	deadline := time.Now().Add(pageTimeout)
	for {
		location := b.readLocation(t)
		if strings.Contains(location, prefix) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("still at %s, want %s", location, prefix)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

// clickButton clicks the button by its name: its text or, on a button with only an icon, its label.
func (b *e2eBrowser) clickButton(t *testing.T, name string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//button[normalize-space()=%q or @aria-label=%q]`, name, name))
}

func (b *e2eBrowser) clickCheckbox(t *testing.T, name string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//*[@role="checkbox" and @aria-label=%q]`, name))
}

// waitRow waits for the table row whose link has the name.
func (b *e2eBrowser) waitRow(t *testing.T, name string) {
	t.Helper()
	b.run(t, chromedp.WaitVisible(fmt.Sprintf(`//td//a[normalize-space()=%q]`, name), chromedp.BySearch))
}

// clickDialogButton clicks the button of the open dialog, which repeats the label of the button that opened it.
func (b *e2eBrowser) clickDialogButton(t *testing.T, label string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//*[@role="dialog" or @role="alertdialog"]//button[normalize-space()=%q]`, label))
}

func (b *e2eBrowser) clickLink(t *testing.T, label string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//a[normalize-space()=%q]`, label))
}

// click finds the first element the page shows, anew on every try, and clicks its center with the mouse: node ids the
// browser handed out before a dialog closed go stale, and closed lists stay in the page, hidden. It waits for the
// element to be in the same place on two tries, since a menu opens before it is placed, and scrolls only to an element
// out of sight, since a scroll moves an open menu again.
func (b *e2eBrowser) click(t *testing.T, xpath string) {
	t.Helper()
	locate := fmt.Sprintf(`(() => {
		const found = document.evaluate(%q, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
		const e = Array.from({length: found.snapshotLength}, (_, i) => found.snapshotItem(i)).find((n) => {
			const r = n.getBoundingClientRect();
			return r.width > 0 && r.height > 0;
		});
		if (!e) return null;
		const r = e.getBoundingClientRect();
		const x = r.x + r.width / 2, y = r.y + r.height / 2;
		const hit = document.elementFromPoint(x, y);
		if (!hit || !(hit === e || e.contains(hit))) {
			e.scrollIntoView({block: "center"});
			delete window.e2eClick;
			return null;
		}
		const last = window.e2eClick;
		window.e2eClick = {e, x, y};
		if (!last || last.e !== e || last.x !== x || last.y !== y) return null;
		delete window.e2eClick;
		return [x, y];
	})()`, xpath)
	at := b.waitPoint(t, xpath, locate)
	b.run(t, chromedp.MouseClickXY(at[0], at[1]))
	t.Logf("clicked %s at %v", xpath, at)
}

// waitPoint asks the page for the point of the element until it has one. The page may be replaced between two tries,
// as after a sign-in, and the next try asks the new one.
func (b *e2eBrowser) waitPoint(t *testing.T, xpath, locate string) []float64 {
	t.Helper()
	ctx, cancel := context.WithTimeout(b.ctx, clickTimeout)
	defer cancel()
	for {
		var at []float64
		err := chromedp.Run(ctx, chromedp.Evaluate(locate, &at))
		if len(at) == 2 {
			return at
		}
		if ctx.Err() != nil {
			page := b.readRedacted()
			t.Fatalf("nothing to click for %s (%v) at %s:\n%s", xpath, err, page.Location, tail(page.Text, 1500))
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func (b *e2eBrowser) fill(t *testing.T, selector, text string) {
	t.Helper()
	b.run(t,
		chromedp.WaitVisible(selector, chromedp.ByQuery),
		chromedp.Focus(selector, chromedp.ByQuery),
		chromedp.Evaluate(`document.activeElement.select && document.activeElement.select()`, nil),
		input.InsertText(text),
	)
}

// pick opens the select labelled by the trigger's id and picks the option.
func (b *e2eBrowser) pick(t *testing.T, triggerID, option string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//*[@id=%q]`, triggerID))
	b.click(t, fmt.Sprintf(`//*[@role="option" and normalize-space()=%q]`, option))
}

// checkSideBySide fails when a field runs into the one at its right.
func (b *e2eBrowser) checkSideBySide(t *testing.T, fieldIDs ...string) {
	t.Helper()
	var overlaps []string
	b.run(t, chromedp.Evaluate(fmt.Sprintf(`((ids) => ids.slice(1).flatMap((id, i) => {
		const left = document.getElementById(ids[i]).getBoundingClientRect();
		const right = document.getElementById(id).getBoundingClientRect();
		return left.right > right.left ? [ids[i] + " over " + id] : [];
	}))(%s)`, toJSON(t, fieldIDs)), &overlaps))
	if len(overlaps) > 0 {
		t.Errorf("fields overlap: %v", overlaps)
	}
}

func (b *e2eBrowser) readValue(t *testing.T, selector string) string {
	t.Helper()
	var value string
	b.run(t, chromedp.WaitVisible(selector, chromedp.ByQuery), chromedp.Value(selector, &value, chromedp.ByQuery))
	return value
}

// totpCodes answers TOTP codes of the secret never twice in the same period: Kagi refuses a code used before.
type totpCodes struct {
	secret string
	used   string
}

func (c *totpCodes) readFresh(t *testing.T) string {
	t.Helper()
	for {
		code := readTOTP(t, c.secret)
		if code != c.used {
			c.used = code
			return code
		}
		time.Sleep(time.Second)
	}
}

func readTOTP(t *testing.T, secret string) string {
	t.Helper()
	code, err := totp.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	return code
}
