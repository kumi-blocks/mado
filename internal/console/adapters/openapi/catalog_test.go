package openapi

import (
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/kumi-blocks/mado/contracts"
	"github.com/kumi-blocks/mado/internal/console/domain"
)

var services = []string{domain.ServiceKagi, domain.ServiceKanri, domain.ServiceKura, domain.ServiceNagare, domain.ServiceKiroku, domain.ServiceMamori}

// The real contracts load into one catalog without conflicting patterns.
func TestTheProductContractsLoadIntoTheCatalog(t *testing.T) {
	ops, err := ReadOperations(contracts.FS, services)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = domain.NewCatalog(ops); err != nil {
		t.Fatal(err)
	}
	perService := map[string]int{}
	var money, withMFA, fresh, anyToken []string
	for _, op := range ops {
		perService[op.Service]++
		if op.NeedsMFA {
			withMFA = append(withMFA, op.Service+"."+op.ID)
		}
		if op.MovesMoney {
			money = append(money, op.Service+"."+op.ID)
		}
		if op.NeedsFreshMFA {
			fresh = append(fresh, op.Service+"."+op.ID)
		}
		if op.ID == "" {
			t.Errorf("%+v has no id", op)
		}
		if op.Permission == "" {
			anyToken = append(anyToken, op.Service+"."+op.ID)
		}
	}
	for _, s := range services {
		if perService[s] == 0 {
			t.Errorf("%s has no operation", s)
		}
	}
	checkOperations(t, "money", money, "kura.createTransaction", "kura.reverseTransaction", "kura.createHold", "kura.commitHold",
		"kura.cancelHold", "kura.createScheduledTransaction", "kura.cancelScheduledTransaction", "mamori.createDecision", "mamori.createUnguardedDecision",
		"mamori.confirmDecision", "mamori.releaseDecision", "mamori.getDecisionOutcome", "mamori.createEvaluation")
	checkOperations(t, "money and step_up", withMFA, append(money, "kura.setOverdraftLimit", "kura.putFeePackage",
		"kura.deactivateFeePackage", "kiroku.createExport", "kiroku.updateSettings", "kagi.createApp", "kagi.deleteApp", "kagi.replaceAppScopes",
		"kagi.rotateAppSecret", "kagi.endPreviousAppSecret",
		"kagi.updateBranding", "kagi.deleteBrandingLogo", "kagi.replaceBrandingLogo", "kagi.replaceIpAllowlist", "kagi.rotateSigningKey",
		"kagi.updateMfaPolicy", "kagi.updatePasswordPolicy", "kagi.updatePasswordRecovery", "kagi.updateSignInPolicy",
		"kagi.updateSystemSettings", "kagi.createProfile", "kagi.deleteProfile", "kagi.replaceProfile", "kagi.createUser",
		"kagi.updateUserAccess", "kagi.updateUserBreakGlass", "kagi.unlinkFederatedIdentity", "mamori.createPolicy", "mamori.updatePolicyDraft",
		"mamori.createSimulation", "mamori.approveReview", "mamori.refuseReview")...)
	checkOperations(t, "fresh_mfa", fresh, "kanri.createPlan", "kanri.createPlanVersion", "kanri.createTenant", "kanri.changeTenantContract",
		"kanri.suspendTenant", "kanri.reactivateTenant", "kanri.requestTenantClose", "kanri.approveTenantClose", "kanri.registerLicense",
		"kanri.cancelLicense", "kanri.switchExtension", "kagi.claimIdentityDomain", "kagi.deleteIdentityDomain", "kagi.verifyIdentityDomain",
		"kagi.createIdentityProvider", "kagi.deleteConnection", "kagi.deleteIdentityProvider", "kagi.replaceIdentityProvider", "kagi.saveEmailProvider",
		"kagi.deleteEmailProvider", "kagi.testEmailProvider", "kagi.saveSmsProvider", "kagi.deleteSmsProvider", "kagi.testSmsProvider",
		"kagi.releaseTenantDomain", "kagi.listInvitations", "kagi.inviteFirstAdmin", "kagi.cancelInvitation", "kagi.resendInvitation",
		"kagi.confirmInvitation", "kagi.confirmOperator", "kagi.createConnection", "kagi.getTenantRecovery", "kagi.startTenantRecovery", "kagi.saveRecoveryContact",
		"kagi.deleteRecoveryContact", "kagi.cancelRecovery", "kagi.resetUserMfa", "mamori.publishPolicy", "mamori.revertPolicy", "mamori.putContext")
	if !slices.Equal(anyToken, []string{"kagi.getBranding", "kagi.getBrandingLogo", "kagi.getScopeCatalog", "kagi.getSystemSettings"}) {
		t.Errorf("operations open to any token = %v", anyToken)
	}
}

func checkOperations(t *testing.T, mark string, got []string, want ...string) {
	t.Helper()
	if got, want = slices.Sorted(slices.Values(got)), slices.Sorted(slices.Values(want)); !slices.Equal(got, want) {
		t.Errorf("operations marked %s = %v, want %v", mark, got, want)
	}
}

func TestTheOwnTenantOfKanriIsInTheCatalog(t *testing.T) {
	ops, err := ReadOperations(contracts.FS, []string{domain.ServiceKanri})
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := domain.NewCatalog(ops)
	if err != nil {
		t.Fatal(err)
	}
	op, ok := catalog.FindOperation(domain.ServiceKanri, http.MethodGet, "/kanri/v1/tenant")
	if !ok || op.ID != "getOwnTenant" {
		t.Fatalf("op = %+v, %v", op, ok)
	}
}

func TestPublicOperationsStayOutAndAnyTokenOperationsComeIn(t *testing.T) {
	raw := []byte(`
components:
  securitySchemes:
    bearerAuth: {type: http, scheme: bearer}
x-kumi-scopes:
  scopes:
    - {name: "x:y:read", callers: [person], tenant: own}
paths:
  /v1/public:
    get:
      operationId: readPublic
  /v1/either:
    get:
      operationId: readEither
      security:
        - bearerAuth: [x:y:read]
        - bearerAuth: [x:z:read]
  /v1/catalog:
    get:
      operationId: readCatalog
      security:
        - bearerAuth: []
  /v1/private:
    get:
      operationId: readPrivate
      security:
        - bearerAuth: [x:y:read]
`)
	ops, err := parseOperations("x", raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(ops) != 2 || ops[0].ID != "readCatalog" || ops[0].Permission != "" || ops[1].ID != "readPrivate" {
		t.Fatalf("ops = %+v", ops)
	}
}

// Kagi's sign-in asks for the console's client assertion, not a token: the console never forwards it.
func TestAnOperationOfAnotherSchemeThanTheTokenIsNotForwarded(t *testing.T) {
	ops, err := parseOperations("kagi", []byte(`
components:
  securitySchemes:
    bearerAuth: {type: http, scheme: bearer}
    consoleClient: {type: apiKey, in: header, name: Kumi-Client-Assertion}
x-kumi-scopes:
  scopes:
    - {name: "kagi:users:read", callers: [person, app], tenant: own}
paths:
  /v1/sign-in/password:
    post: {operationId: signInWithPassword, security: [{consoleClient: []}]}
  /v1/users:
    get: {operationId: listUsers, security: [{bearerAuth: [kagi:users:read]}]}
`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ops) != 1 || ops[0].ID != "listUsers" {
		t.Fatalf("operations = %+v", ops)
	}
}

// A contract with the x-kumi-scopes block says which scopes ask for the second factor; a fixed list no longer does.
func TestTheStepUpComesFromTheMarksOfTheContract(t *testing.T) {
	ops, err := parseOperations("kanri", []byte(`
components:
  securitySchemes:
    bearerAuth: {type: http, scheme: bearer}
x-kumi-scopes:
  module: kanri
  scopes:
    - {name: "kanri:tenants:read", description: Read tenants, label: {en: Tenants, pt: Tenants}, callers: [operator], tenant: customers}
    - {name: "kanri:plans:write", description: Change plans, label: {en: Plans, pt: Planos}, callers: [operator], tenant: installation, marks: [step_up]}
    - {name: "kanri:tenants:lifecycle", description: Suspend tenants, label: {en: Tenants, pt: Tenants}, callers: [operator], tenant: customers, marks: [fresh_mfa]}
paths:
  /kanri/v1/tenants:
    get: {operationId: listTenants, security: [{bearerAuth: ["kanri:tenants:read"]}]}
  /kanri/v1/plans:
    post: {operationId: createPlan, security: [{bearerAuth: ["kanri:plans:write"]}]}
  /kanri/v1/tenants/{id}/suspend:
    post: {operationId: suspendTenant, security: [{bearerAuth: ["kanri:tenants:lifecycle"]}]}
`))
	if err != nil {
		t.Fatal(err)
	}
	needs, fresh := map[string]bool{}, map[string]bool{}
	for _, op := range ops {
		needs[op.ID], fresh[op.ID] = op.NeedsMFA, op.NeedsFreshMFA
	}
	if needs["listTenants"] || !needs["createPlan"] || needs["suspendTenant"] {
		t.Fatalf("step-up = %v", needs)
	}
	if fresh["listTenants"] || fresh["createPlan"] || !fresh["suspendTenant"] {
		t.Fatalf("fresh mfa = %v", fresh)
	}
}

func TestAContractThatDoesNotSayWhoCallsAScopeIsRefused(t *testing.T) {
	const contract = `
components:
  securitySchemes:
    bearerAuth: {type: http, scheme: bearer}
x-kumi-scopes:
  scopes:
    - {name: "x:y:read"%s}
paths:
  /v1/private:
    get: {operationId: readPrivate, security: [{bearerAuth: ["%s"]}]}
`
	for name, raw := range map[string]string{
		"no callers":       fmt.Sprintf(contract, "", "x:y:read"),
		"undeclared scope": fmt.Sprintf(contract, ", callers: [person], tenant: own", "x:z:read"),
	} {
		if ops, err := parseOperations("x", []byte(raw)); err == nil {
			t.Errorf("%s: operations = %+v", name, ops)
		}
	}
}
