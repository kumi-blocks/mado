//go:build integration

package integration

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/cdproto/input"
	"github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/chromedp"
	"github.com/moby/moby/api/types/container"
	"github.com/pquerna/otp/totp"
	"github.com/testcontainers/testcontainers-go"
)

const (
	browserImage   = "chromedp/headless-shell@sha256:4e0b5aa7371da0f37d5aec4287254ee074753ad220a25206332a11459ae2e0b0"
	pageTimeout    = 45 * time.Second
	screenshotsEnv = "MADO_E2E_SCREENSHOTS"
)

// e2eBrowser is Chromium in a container on the host's network, so the console and Kagi are both on localhost, a
// secure context where the console's __Host- cookie works over http.
type e2eBrowser struct {
	ctx   context.Context
	shots string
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
		var location, text string
		_ = chromedp.Run(b.ctx, chromedp.Location(&location), chromedp.Evaluate(`document.body ? document.body.innerText : ""`, &text))
		b.shot(t, "failure")
		t.Fatalf("%v at %s:\n%s", err, location, tail(text, 1500))
	}
}

func (b *e2eBrowser) open(t *testing.T, target string) {
	t.Helper()
	b.run(t, chromedp.Navigate(target))
}

func (b *e2eBrowser) shot(t *testing.T, name string) {
	t.Helper()
	if b.shots == "" {
		return
	}
	var png []byte
	if err := chromedp.Run(b.ctx, chromedp.FullScreenshot(&png, 90)); err != nil {
		t.Logf("screenshot %s: %v", name, err)
		return
	}
	writeTestFile(t, filepath.Join(b.shots, name+".png"), png)
}

// stepUp signs in again through Kagi with the second factor, from the console button that asks for it.
func (b *e2eBrowser) stepUp(t *testing.T, button, username, password, secret string) {
	t.Helper()
	b.clickButton(t, button)
	b.signInToKagi(t, username, password)
	b.passMFA(t, secret)
	b.waitText(t, "Signed in with a second factor")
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

func (b *e2eBrowser) readLocation(t *testing.T) string {
	t.Helper()
	var location string
	b.run(t, chromedp.Location(&location))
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
			b.shot(t, "failure")
			t.Fatalf("still at %s, want %s", location, prefix)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

func (b *e2eBrowser) clickButton(t *testing.T, label string) {
	t.Helper()
	b.click(t, fmt.Sprintf(`//button[normalize-space()=%q]`, label))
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

// click finds the element anew on every try and clicks its center with the mouse: node ids the browser handed out
// before a dialog closed go stale.
func (b *e2eBrowser) click(t *testing.T, xpath string) {
	t.Helper()
	locate := fmt.Sprintf(`(() => {
		const e = document.evaluate(%q, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
		if (!e) return null;
		e.scrollIntoView({block: "center"});
		const r = e.getBoundingClientRect();
		if (r.width === 0 || r.height === 0) return null;
		const x = r.x + r.width / 2, y = r.y + r.height / 2;
		const hit = document.elementFromPoint(x, y);
		return hit && (hit === e || e.contains(hit)) ? [x, y] : null;
	})()`, xpath)
	var at []float64
	b.run(t, chromedp.Poll(locate, &at, chromedp.WithPollingInterval(100*time.Millisecond)))
	b.run(t, chromedp.MouseClickXY(at[0], at[1]))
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

func (b *e2eBrowser) readValue(t *testing.T, selector string) string {
	t.Helper()
	var value string
	b.run(t, chromedp.WaitVisible(selector, chromedp.ByQuery), chromedp.Value(selector, &value, chromedp.ByQuery))
	return value
}

// signInToKagi fills Kagi's login page.
func (b *e2eBrowser) signInToKagi(t *testing.T, username, password string) {
	t.Helper()
	b.fill(t, "#username", username)
	b.fill(t, "#password", password)
	b.run(t, chromedp.Click(`button[type="submit"]`, chromedp.ByQuery))
}

// passMFA answers Kagi's second-factor page.
func (b *e2eBrowser) passMFA(t *testing.T, secret string) {
	t.Helper()
	b.run(t, chromedp.WaitVisible(`input.verification-code-box`, chromedp.ByQuery), chromedp.Sleep(700*time.Millisecond))
	b.typeCode(t, readTOTP(t, secret))
	var onPage bool
	b.run(t, chromedp.Sleep(500*time.Millisecond), chromedp.Evaluate(`!!document.querySelector("input.verification-code-box")`, &onPage))
	if onPage {
		b.clickButton(t, "Verify Code")
	}
}

// setUpMFA enrolls the TOTP Kagi requires on the first sign-in and answers its secret.
func (b *e2eBrowser) setUpMFA(t *testing.T) string {
	t.Helper()
	secret := b.readValue(t, `input[readonly].font-mono`)
	b.typeCode(t, readTOTP(t, secret))
	b.run(t, chromedp.Sleep(700*time.Millisecond))
	b.clickButton(t, "Enable")
	return secret
}

func (b *e2eBrowser) typeCode(t *testing.T, code string) {
	t.Helper()
	b.fill(t, `input.verification-code-box`, code)
}

func readTOTP(t *testing.T, secret string) string {
	t.Helper()
	code, err := totp.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	return code
}
