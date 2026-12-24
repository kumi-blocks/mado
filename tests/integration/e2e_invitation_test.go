//go:build integration

package integration

import (
	"net/http"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// inviteFirstAdmin sends the invitation from the operator's page of the tenant, which then shows it open and has no
// link or password to show.
func inviteFirstAdmin(t *testing.T, b *e2eBrowser, madoURL string, tenant ids.UUID, admin kagiPerson) {
	t.Helper()
	b.open(t, madoURL+"/ops/people?tenant="+tenant.String())
	b.waitText(t, "No invitations yet")
	b.clickButton(t, "Invite administrator")
	b.fill(t, "#person-email", admin.readEmail())
	b.fill(t, "#person-name", admin.name)
	b.fill(t, "#person-username", admin.username)
	b.shot(t, "01a-invite-first-admin")
	b.clickDialogButton(t, "Ask for the invitation")
	b.waitText(t, "Waiting for the answer")
	b.shot(t, "01b-invitation-sent")
	invitations := b.fetchText(t, "/api/kagi/v1/tenants/"+tenant.String()+"/invitations")
	if !strings.Contains(invitations, admin.readEmail()) || strings.Contains(invitations, "token") || strings.Contains(invitations, "password") {
		t.Error("the operator reads the invitations without the invited email, or with a token or a password")
	}
}

// acceptInvitation opens the link from the test mail server, as the invited person does, and chooses the password on
// the console's page. The link works once.
func acceptInvitation(t *testing.T, b *e2eBrowser, k *realKagi, madoURL string, admin kagiPerson, password string) {
	t.Helper()
	link := k.readEmailLink(t, admin.readEmail(), madoURL+"/accept-invitation#token=")
	b.open(t, link)
	b.waitText(t, "Welcome to the Kumi console")
	if location := b.readLocation(t); location != madoURL+"/accept-invitation" {
		t.Error("the token stayed in the address of the invitation page")
	}
	b.fill(t, "#new-password", password)
	b.fill(t, "#confirm-password", password)
	b.shot(t, "02-accept-invitation")
	b.clickButton(t, "Set my password")
	b.waitText(t, "Your account is ready")

	b.open(t, madoURL+"/sign-in")
	b.open(t, link)
	b.fill(t, "#new-password", password+"-again")
	b.fill(t, "#confirm-password", password+"-again")
	b.clickButton(t, "Set my password")
	b.waitText(t, "This invitation expired or was already used.")
	b.clickButton(t, "Go to the sign-in")
	b.waitPathPrefix(t, madoURL+"/sign-in")
}

// grantScopes gives the invited admin the scopes of the products, which the tenant-admin profile does not have, with
// an app of the tenant.
func (k *realKagi) grantScopes(t *testing.T, tenantToken string, person kagiPerson, scopes []string) {
	t.Helper()
	var users struct {
		Data []struct {
			ID       string `json:"user_id"`
			Username string `json:"username"`
		} `json:"data"`
	}
	k.callAPI(t, tenantToken, http.MethodGet, "/v1/users", "", &users)
	for _, user := range users.Data {
		if user.Username == person.username {
			k.callAPI(t, tenantToken, http.MethodPut, "/v1/users/"+user.ID+"/access",
				toJSON(t, map[string]any{"profiles": []string{"tenant-admin"}, "scopes": scopes}), nil)
			return
		}
	}
	t.Fatalf("%s is not among the tenant's people: %+v", person.username, users.Data)
}

// enterFirstAdmin takes the first admin of the tenant from the operator's invitation to the console's first page, with
// the second factor enrolled, and answers its codes.
func enterFirstAdmin(t *testing.T, b *e2eBrowser, k *realKagi, madoURL string, tenant ids.UUID, admin kagiPerson, password string) *totpCodes {
	t.Helper()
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
	codes := &totpCodes{secret: b.readValue(t, `input[aria-label="Setup key"]`)}
	b.fill(t, "#passcode", codes.readFresh(t))
	b.clickButton(t, "Verify")
	b.clickButton(t, "Continue to the console")
	b.waitText(t, "Contracted")
	return codes
}
