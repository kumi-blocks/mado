//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/kb"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

const (
	mamoriPolicyName = "Pix out"
	mamoriContextKey = "pix-out"
)

var (
	largeTransfer = mamoriFinding{Kind: "rule", Code: "large-transfer", Effect: "review", Reason: "matched"}
	dailyTotal    = mamoriFinding{Kind: "limit", Code: "daily-total", Effect: "deny", Reason: "exceeded"}
)

// mamoriWalk is the browser and what the steps of the walk leave to the next ones.
type mamoriWalk struct {
	*e2eBrowser
	madoURL string
	mamori  *e2eMamori
	// advised is the decision made while the context was in advisory mode, and waiting one nobody answers.
	advised, waiting string
}

// TestTheConsoleInABrowserControlsTransactions is the e2e of the Mamori screens (ADR 43): the first admin of a
// customer that contracted only Mamori writes, publishes and reverts a policy, gives it to a context, reads what it
// answered to an app, answers the reviews and simulates the draft, meeting the errors Mamori gives on the way. A person
// who only reads decisions then finds only their pages. Kagi is the real one, and Mamori a stand-in held to its contract.
func TestTheConsoleInABrowserControlsTransactions(t *testing.T) {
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
	products := startE2EProducts(t, k.url, []string{"mamori"})
	tenant := ids.NewV7()
	k.provisionTenant(t, tenant, []string{"mamori"})
	startE2EConsole(ctx, t, listener, madoURL, k, products)
	w := &mamoriWalk{e2eBrowser: startBrowser(ctx, t), madoURL: madoURL, mamori: products.mamori}
	reader := kagiPerson{username: "bia", name: "Bia"}
	readerPassword := "Bia-" + ids.NewV7().String()[:18]

	w.step(t, "the first admin finds the Mamori pages in the menu", func(t *testing.T) {
		enterFirstAdmin(t, w.e2eBrowser, k, madoURL, tenant, kagiPerson{username: "ana", name: "Ana Admin"}, "Acme-"+ids.NewV7().String()[:18])
		w.checkMenu(t, []string{"Policies", "Contexts", "Reviews", "Decisions"}, []string{"Ledgers"})
	})
	w.step(t, "the admin writes a policy, fixes the rule Mamori refuses and publishes it", w.checkPolicyDraft)
	w.step(t, "the admin goes back to an earlier version", w.checkPolicyRevert)
	w.step(t, "the admin gives the policy to a context", w.checkContexts)
	w.step(t, "the admin reads what the policy answered to the app", w.checkDecisions)
	w.step(t, "the admin answers the reviews", w.checkReviews)
	w.step(t, "the admin simulates the draft on past transactions", w.checkSimulation)
	w.step(t, "a page of a Mamori that does not answer says so and reads again", w.checkOutage)
	w.step(t, "a person who only reads decisions finds only their pages", func(t *testing.T) {
		w.callKagi(t, "/v1/profiles", map[string]any{"name": "decision-readers", "scopes": []string{"mamori:decisions:read"}},
			http.StatusCreated)
		w.callKagi(t, "/v1/users", map[string]any{"username": reader.username, "display_name": reader.name, "email": reader.readEmail(),
			"password": readerPassword, "profiles": []string{"decision-readers"}}, http.StatusCreated)
		w.signOut(t)
		w.waitText(t, "Sign in to the Kumi console")
		signInFirstTime(t, w.e2eBrowser, reader, readerPassword)
		w.checkReader(t)
	})
}

func (w *mamoriWalk) checkMenu(t *testing.T, shown, hidden []string) {
	t.Helper()
	w.run(t, chromedp.WaitVisible(fmt.Sprintf(`//nav[@aria-label="Main"]//a[normalize-space()=%q]`, shown[0]), chromedp.BySearch))
	menu := w.readMenu(t)
	for _, label := range shown {
		if !slices.Contains(menu, label) {
			t.Errorf("the menu %v lacks %s; /bff/me = %s", menu, label, w.readMe(t))
		}
	}
	for _, label := range hidden {
		if slices.Contains(menu, label) {
			t.Errorf("the menu %v has %s", menu, label)
		}
	}
}

// choose picks a value of a group whose values are all in sight. The group is found by its id, which has a random part
// in the rows of a policy, so the end of it is enough.
func (w *mamoriWalk) choose(t *testing.T, group, value string) {
	t.Helper()
	w.click(t, fmt.Sprintf(`//*[substring(@id, string-length(@id) - %d) = %q]//button[normalize-space()=%q]`, len(group)-1, group, value))
}

// confirmAction opens a confirmation and confirms it with the same label.
func (w *mamoriWalk) confirmAction(t *testing.T, label string) {
	t.Helper()
	w.clickButton(t, label)
	w.click(t, fmt.Sprintf(`//*[@role="alertdialog"]//button[normalize-space()=%q]`, label))
}

func (w *mamoriWalk) openTab(t *testing.T, name string) {
	t.Helper()
	w.click(t, fmt.Sprintf(`//*[@role="tab" and normalize-space()=%q]`, name))
}

// openRecord opens a record from its row of the list, whose link shows only a date.
func (w *mamoriWalk) openRecord(t *testing.T, path string) {
	t.Helper()
	w.click(t, fmt.Sprintf(`//td//a[@href=%q]`, path))
	w.waitPathPrefix(t, w.madoURL+path)
}

// waitRows waits until the table shows as many rows as records with a link.
func (w *mamoriWalk) waitRows(t *testing.T, table string, want int) {
	t.Helper()
	rows := fmt.Sprintf(`document.querySelectorAll('table[aria-label=%q] tbody tr td a').length === %d`, table, want)
	w.run(t, chromedp.Poll(rows, nil, chromedp.WithPollingInterval(200*time.Millisecond)))
}

func (w *mamoriWalk) readOnlyPolicy(t *testing.T) mamoriPolicy {
	t.Helper()
	policies := w.mamori.readPolicies()
	if len(policies) != 1 {
		t.Fatalf("policies = %+v", policies)
	}
	return policies[0]
}

func (w *mamoriWalk) checkPolicyDraft(t *testing.T) {
	w.clickLink(t, "Policies")
	w.waitText(t, "No policies yet")
	w.clickButton(t, "Create policy")
	w.fill(t, "#policy-name", mamoriPolicyName)
	w.clickDialogButton(t, "Create policy")
	w.waitPathPrefix(t, w.madoURL+"/control/policies/")
	w.waitText(t, "Never published")

	w.clickButton(t, "Add rule")
	w.fill(t, `[id^="rule-"][id$="-code"]`, largeTransfer.Code)
	w.fill(t, `[id^="rule-"][id$="-expression"]`, "amount > 500000")
	w.clickButton(t, "Save draft")
	w.waitText(t, "a rule that reads amount must name its asset")
	w.waitText(t, "1 item to fix")
	w.shot(t, "40-policy-refused")
	if policy := w.readOnlyPolicy(t); policy.Revision != 1 || len(policy.Rules) != 0 {
		t.Fatalf("Mamori kept the draft it refused: %+v", policy)
	}

	w.fill(t, `[id^="rule-"][id$="-asset"]`, "BRL")
	w.clickButton(t, "Add limit")
	w.fill(t, `[id^="limit-"][id$="-code"]`, dailyTotal.Code)
	w.choose(t, "-on_exceed", "Deny")
	w.fill(t, `[id^="limit-"][id$="-asset"]`, "BRL")
	w.fill(t, `[id^="limit-"][id$="-ceiling"]`, "10000.50")
	w.shot(t, "41-policy-draft")
	w.clickButton(t, "Save draft")
	w.waitText(t, "Draft saved. Publish it to put it in force.")
	policy := w.readOnlyPolicy(t)
	if policy.Revision != 2 || len(policy.Rules) != 1 || len(policy.Limits) != 1 || policy.ReviewExpiresIn != 86_400 {
		t.Fatalf("the draft Mamori keeps = %+v", policy)
	}
	if rule := policy.Rules[0]; rule["code"] != largeTransfer.Code || rule["asset"] != "BRL" || rule["effect"] != "review" {
		t.Errorf("rule = %v", rule)
	}
	if limit := policy.Limits[0]; limit["ceiling"] != "1000050" || limit["on_exceed"] != "deny" || limit["period"] != "day" || limit["per"] != "account" {
		t.Errorf("limit = %v", limit)
	}

	w.confirmAction(t, "Publish")
	w.waitText(t, "Version 1 in force")
	w.shot(t, "42-policy-published")
}

func (w *mamoriWalk) checkPolicyRevert(t *testing.T) {
	w.fill(t, `[id^="limit-"][id$="-ceiling"]`, "500")
	w.waitText(t, "Not saved yet. Save the draft before you simulate or publish it.")
	w.clickButton(t, "Save draft")
	w.run(t, chromedp.WaitNotPresent(`//button[normalize-space()="Discard changes"]`, chromedp.BySearch))
	w.confirmAction(t, "Publish")
	w.waitText(t, "Version 2 in force")
	w.openTab(t, "Versions")
	w.waitRows(t, "Versions", 2)
	w.confirmAction(t, "Go back to it")
	w.waitText(t, "Goes back to version 1")
	w.waitText(t, "Version 3 in force")
	w.shot(t, "43-policy-reverted")
	policy := w.readOnlyPolicy(t)
	if inForce := policy.versions[policy.PublishedVersion-1]; inForce.RevertedFrom != 1 || inForce.Limits[0]["ceiling"] != "1000050" {
		t.Errorf("the version in force = %+v", inForce)
	}
	if policy.Limits[0]["ceiling"] != "50000" {
		t.Errorf("going back changed the draft: %v", policy.Limits)
	}

	w.clickLink(t, "Policies")
	w.waitRow(t, mamoriPolicyName)
	w.clickButton(t, "Create policy")
	w.fill(t, "#policy-name", mamoriPolicyName)
	w.clickDialogButton(t, "Create policy")
	w.waitText(t, "A policy with this name already exists.")
	w.clickDialogButton(t, "Cancel")
	w.readOnlyPolicy(t)
}

// checkContexts gives the policy to a context in advisory mode, where the app is always told to go on, and then makes
// it enforce.
func (w *mamoriWalk) checkContexts(t *testing.T) {
	w.clickLink(t, "Contexts")
	w.waitText(t, "No contexts yet")
	w.clickButton(t, "Add context")
	w.fill(t, "#context-name", "kura:transfers")
	w.click(t, `//*[@id="context-policy"]`)
	w.click(t, fmt.Sprintf(`//*[@role="option" and contains(normalize-space(), %q)]`, mamoriPolicyName))
	w.clickDialogButton(t, "Add context")
	w.waitText(t, "A name that starts with kura: needs the ID of a ledger after it.")
	w.shot(t, "44-context-refused")
	w.fill(t, "#context-name", mamoriContextKey)
	w.clickDialogButton(t, "Add context")
	w.waitText(t, mamoriContextKey+" is in advisory mode")
	w.advised = w.mamori.decide(t, mamoriAsk{context: mamoriContextKey, amount: 1_200_000, verdict: "deny", findings: []mamoriFinding{dailyTotal}})

	w.clickButton(t, "Change "+mamoriContextKey)
	w.choose(t, "context-mode", "Enforce")
	w.shot(t, "45-context-enforce")
	w.clickDialogButton(t, "Save")
	w.waitText(t, mamoriContextKey+" now enforces its policy")
}

func (w *mamoriWalk) checkDecisions(t *testing.T) {
	w.mamori.decide(t, mamoriAsk{context: mamoriContextKey, amount: 1_050, verdict: "allow"})
	w.mamori.decide(t, mamoriAsk{context: mamoriContextKey, amount: 1_300_000, verdict: "deny", findings: []mamoriFinding{dailyTotal}})
	w.clickLink(t, "Decisions")
	w.waitRows(t, "Decisions", 3)
	w.waitText(t, "R$10.50")

	w.click(t, `//button[@aria-label="Policy said"]`)
	w.click(t, `//*[@role="option" and normalize-space()="Deny"]`)
	w.waitPathPrefix(t, w.madoURL+"/control/decisions?verdict=deny")
	w.waitRows(t, "Decisions", 2)
	w.shot(t, "46-decisions-denied")
	w.fill(t, `input[aria-label="Context"]`, "boleto")
	w.run(t, chromedp.KeyEvent(kb.Enter))
	w.waitText(t, "No decision matches these filters")
	w.clickButton(t, "Clear filters")
	w.waitRows(t, "Decisions", 3)

	w.openRecord(t, "/control/decisions/"+w.advised)
	w.waitText(t, "The policy would have denied it")
	w.waitText(t, "The transaction did not fit in the limit")
	w.waitText(t, mamoriPolicyName+", version 3")
	w.waitText(t, "acc-1")
	w.shot(t, "47-decision")
}

func (w *mamoriWalk) openReview(t *testing.T, id string) {
	t.Helper()
	w.clickLink(t, "Reviews")
	w.openRecord(t, "/control/reviews/"+id)
	w.waitText(t, "Check why it came here and what was asked.")
}

// checkReviews answers each kind of review: an approval, a refusal, one the app asked again under the person, one that
// no longer fits a limit and one the person started, which stays waiting.
func (w *mamoriWalk) checkReviews(t *testing.T) {
	admin := w.readOnlyPolicy(t).versions[0].PublishedBy
	ask := mamoriAsk{context: mamoriContextKey, amount: 700_000, verdict: "review", findings: []mamoriFinding{largeTransfer}}
	approved, refused, repeated := w.mamori.decide(t, ask), w.mamori.decide(t, ask), w.mamori.decide(t, ask)
	overLimit, own := ask, ask
	overLimit.limitDenies = true
	own.initiator = admin
	exceeded := w.mamori.decide(t, overLimit)
	w.waiting = w.mamori.decide(t, own)

	w.clickLink(t, "Reviews")
	w.waitRows(t, "Reviews", 5)
	w.shot(t, "48-reviews")
	w.openReview(t, approved)
	w.clickButton(t, "Approve")
	w.waitText(t, "Write the reason")
	w.fill(t, "#review-reason", "Known payee")
	w.clickButton(t, "Approve")
	w.waitText(t, "Approved. The app may go on.")
	w.waitText(t, "Known payee")
	w.shot(t, "49-review-approved")
	w.checkReview(t, approved, "reserved", "approved")

	w.openReview(t, refused)
	w.fill(t, "#review-reason", "Payee on the block list")
	w.clickButton(t, "Refuse")
	w.waitAnswer(t, "Refused")
	w.checkReview(t, refused, "denied", "refused")

	w.openReview(t, repeated)
	w.mamori.askAgain(t, repeated)
	w.fill(t, "#review-reason", "Checked by phone")
	w.clickButton(t, "Approve")
	w.waitText(t, "The app asked again after you opened this")
	w.checkReview(t, repeated, "in_review", "")
	w.clickButton(t, "I checked attempt 2")
	w.clickButton(t, "Approve")
	w.waitAnswer(t, "Approved")
	w.checkReview(t, repeated, "reserved", "approved")

	w.openReview(t, exceeded)
	w.fill(t, "#review-reason", "Known payee")
	w.clickButton(t, "Approve")
	w.waitText(t, "Other transactions used up a limit that denies")
	w.checkReview(t, exceeded, "in_review", "")
	w.clickButton(t, "Refuse")
	w.waitAnswer(t, "Refused")
	w.checkReview(t, exceeded, "denied", "refused")

	w.openReview(t, w.waiting)
	w.fill(t, "#review-reason", "Mine")
	w.clickButton(t, "Approve")
	w.waitText(t, "You started this transaction, so someone else has to approve it.")
	w.shot(t, "50-review-own")
	w.checkReview(t, w.waiting, "in_review", "")
	w.clickLink(t, "Reviews")
	w.waitRows(t, "Reviews", 1)
}

// waitAnswer waits for the answer among the facts of the review, and not in a toast of an earlier one.
func (w *mamoriWalk) waitAnswer(t *testing.T, answer string) {
	t.Helper()
	w.run(t, chromedp.WaitVisible(fmt.Sprintf(`//dt[normalize-space()="Answer"]/following-sibling::dd[normalize-space()=%q]`, answer), chromedp.BySearch))
}

// checkReview compares what Mamori keeps: resolution is empty for a review nobody answered.
func (w *mamoriWalk) checkReview(t *testing.T, id, status, resolution string) {
	t.Helper()
	decision := w.mamori.readDecisionOf(t, id)
	got := ""
	if decision.Review != nil {
		got = decision.Review.Resolution
	}
	if decision.Status != status || got != resolution {
		t.Fatalf("the decision is %s and its review %q, want %s and %q", decision.Status, got, status, resolution)
	}
}

func (w *mamoriWalk) checkSimulation(t *testing.T) {
	w.mamori.setReport(map[string]any{"decisions": 8, "changed": 1, "without_data": 3, "missing_metadata": []string{"risk"},
		"assets": []any{map[string]any{"asset": "BRL", "decisions": 8, "changed": 1,
			"verdicts": []any{
				map[string]any{"from": "deny", "to": "deny", "count": 7, "amount": "6000000"},
				map[string]any{"from": "deny", "to": "review", "count": 1, "amount": "1200000"}},
			"largest": []any{map[string]any{"decision_id": w.advised, "decided_at": time.Now().UTC(), "amount": "1200000",
				"from": "deny", "to": "review", "findings": []any{largeTransfer}}}}},
		"findings": []any{map[string]any{"count": 6, "kind": "rule", "code": largeTransfer.Code, "effect": "review", "reason": "matched"}}})
	policy := w.readOnlyPolicy(t)
	w.clickLink(t, "Policies")
	w.clickLink(t, mamoriPolicyName)
	w.clickButton(t, "Simulate")
	w.waitText(t, "Simulate the draft on past transactions")
	w.shot(t, "51-simulate")
	w.clickDialogButton(t, "Simulate")
	w.waitText(t, "Simulation on "+mamoriContextKey)

	// The page reads the simulation again by itself, and the stand-in moves it on each read.
	w.waitText(t, "Going through the decisions")
	w.waitText(t, "Would have another answer")
	w.waitText(t, "This report leaves 3 decisions out")
	w.waitText(t, "R$12,000.00")
	w.shot(t, "52-simulation-report")
	if location := w.readLocation(t); !strings.HasPrefix(location, w.madoURL+"/control/policies/"+policy.ID+"/simulations/") {
		t.Errorf("the report is at %s", location)
	}
	w.openRecord(t, "/control/decisions/"+w.advised)

	w.clickLink(t, "Policies")
	w.clickLink(t, mamoriPolicyName)
	w.openTab(t, "Simulations")
	w.waitRows(t, "Simulations", 1)
	w.checkOpenSimulation(t)
}

// checkOpenSimulation asks for a simulation while another one of the organization is open, which Mamori refuses.
func (w *mamoriWalk) checkOpenSimulation(t *testing.T) {
	t.Helper()
	w.mamori.openSimulation()
	w.openTab(t, "Draft")
	w.clickButton(t, "Simulate")
	w.clickDialogButton(t, "Simulate")
	w.waitText(t, "Another simulation of your organization is still open")
	w.clickDialogButton(t, "Cancel")
	if count := w.mamori.countSimulations(); count != 2 {
		t.Errorf("simulations = %d", count)
	}
}

func (w *mamoriWalk) checkOutage(t *testing.T) {
	w.mamori.setDown(true)
	w.open(t, w.madoURL+"/control/decisions")
	w.waitText(t, "Mamori is out of reach")
	w.shot(t, "53-mamori-down")
	w.mamori.setDown(false)
	w.clickButton(t, "Try again")
	w.waitRows(t, "Decisions", 8)
}

// checkReader walks the pages of a person with only mamori:decisions:read: the review shows with nothing to answer it,
// and Mamori itself refuses the policies to who types their address.
func (w *mamoriWalk) checkReader(t *testing.T) {
	t.Helper()
	w.checkMenu(t, []string{"Reviews", "Decisions"}, []string{"Policies", "Contexts", "Team"})
	w.clickLink(t, "Reviews")
	w.openRecord(t, "/control/reviews/"+w.waiting)
	w.waitText(t, "Waiting for a person with the scope mamori:reviews:write to answer.")
	var offered bool
	w.run(t, chromedp.Evaluate(`[...document.querySelectorAll("button")].some((b) => ["Approve", "Refuse"].includes(b.innerText.trim()))`, &offered))
	if offered {
		t.Error("the console offers the answer of a review to who may not give it")
	}
	w.shot(t, "54-review-read-only")

	w.open(t, w.madoURL+"/control/policies")
	w.waitText(t, "scope mamori:policies:read is required")
	w.shot(t, "55-policies-refused")
	var problem struct {
		Code string `json:"code"`
	}
	raw := w.fetchText(t, "/api/mamori/mamori/v1/policies")
	if err := json.Unmarshal([]byte(raw), &problem); err != nil || problem.Code != "KUMI-0004" {
		t.Errorf("the policies answered %s", raw)
	}
}
