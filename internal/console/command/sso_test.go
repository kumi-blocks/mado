package command

import (
	"context"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// startSSO opens a flow, types the email and goes to the provider, answering the flow id of the login cookie.
func (s signIn) startSSO(t *testing.T, returnTo string) (string, domain.SignInFlow) {
	t.Helper()
	ctx := context.Background()
	out, err := NewStartSignIn(s.deps).Execute(ctx, StartSignInInput{ReturnTo: returnTo})
	if err != nil {
		t.Fatal(err)
	}
	flow, err := readLiveFlow(ctx, s.deps, out.FlowID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = NewDiscoverSignIn(s.deps).Execute(ctx, DiscoverSignInInput{Flow: flow, Email: "ana@acme.test"}); err != nil {
		t.Fatal(err)
	}
	authorizeURL, err := NewStartSSOSignIn(s.deps).Execute(ctx, StartSSOSignInInput{Flow: s.read(flow), Client: domain.SignInClient{IP: "203.0.113.9"}})
	if err != nil || authorizeURL != "https://idp.acme.test/authorize?state=state-1" {
		t.Fatalf("start = %q %v", authorizeURL, err)
	}
	return out.FlowID, s.read(flow)
}

func TestTheProvidersReturnGoesOnToTheSecondFactorWithTheFlowsKeys(t *testing.T) {
	tenant := ids.NewV7()
	s := newSignIn(tenant, ids.Nil)
	ctx := context.Background()
	flowID, flow := s.startSSO(t, "/ledger")
	checkSSOStartSent(t, s.kagi.ssoStarts[0], flow)

	client := domain.SignInClient{IP: "198.51.100.4", UserAgent: "browser"}
	result, err := NewFinishSSOSignIn(s.deps).Execute(ctx, FinishSSOSignInInput{FlowID: flowID, Client: client, State: "state-1", Code: "idp-code"})
	if err != nil || result.Next != domain.StageMFASetup || result.Session != nil {
		t.Fatalf("finish = %+v %v", result, err)
	}
	if finish := s.kagi.ssoFinishes[0]; finish != (domain.SSOFinish{Client: client, FlowToken: "flow-sso", State: "state-1", Code: "idp-code"}) {
		t.Errorf("sso/finish sent = %+v", finish)
	}
	if flow = s.read(flow); flow.Stage != domain.StageMFASetup || flow.FlowToken != "flow-sso-2" || flow.SSOStateHash != nil {
		t.Fatalf("flow after the provider = %+v", flow)
	}
	checkResumed(t, s, flowID, flow)

	result, err = NewConfirmMFA(s.deps).Execute(ctx, FlowStepInput{Flow: flow, Client: client, Passcode: "123456"})
	if err != nil {
		t.Fatal(err)
	}
	checkSignedIn(t, s, result, tenant)
	if x := s.kagi.exchanged[0]; x.Proof.ReadThumbprint() != flow.ProofKeyThumbprint || s.store.sessions[0].ProofKeyThumbprint != flow.ProofKeyThumbprint {
		t.Errorf("the code was redeemed with the key %s, not the one sso/start named", x.Proof.ReadThumbprint())
	}
}

func checkSSOStartSent(t *testing.T, sent domain.SSOStart, flow domain.SignInFlow) {
	t.Helper()
	if sent.Email != "ana@acme.test" || sent.CodeChallenge != domain.BuildCodeChallenge(flow.CodeVerifier) || sent.Nonce != flow.Nonce ||
		sent.DPoPJkt != flow.ProofKeyThumbprint || sent.Client.IP != "203.0.113.9" {
		t.Errorf("sso/start sent = %+v", sent)
	}
	if flow.Stage != domain.StageSSO || flow.FlowToken != "flow-sso" || !flow.HasSSOState("state-1") || flow.HasSSOState("state-2") {
		t.Fatalf("flow at the provider = %+v", flow)
	}
}

func checkResumed(t *testing.T, s signIn, flowID string, flow domain.SignInFlow) {
	t.Helper()
	progress, err := NewResumeSignIn(s.deps).Execute(context.Background(), flowID)
	if err != nil || progress.Stage != domain.StageMFASetup || progress.CSRFToken != flow.CSRFToken || progress.ReturnTo != "/ledger" ||
		progress.Email != "ana@acme.test" {
		t.Fatalf("resume = %+v %v", progress, err)
	}
}

func TestASignInAChallengeAskedForTellsKagiToAskTheSecondFactor(t *testing.T) {
	for _, stepUp := range []bool{true, false} {
		s := newSignIn(ids.NewV7(), ids.Nil)
		ctx := context.Background()
		out, err := NewStartSignIn(s.deps).Execute(ctx, StartSignInInput{ReturnTo: "/ops/plans", StepUp: stepUp})
		if err != nil {
			t.Fatal(err)
		}
		flow, err := readLiveFlow(ctx, s.deps, out.FlowID)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = NewDiscoverSignIn(s.deps).Execute(ctx, DiscoverSignInInput{Flow: flow, Email: "ana@acme.test"}); err != nil {
			t.Fatal(err)
		}
		if _, err = NewStartSSOSignIn(s.deps).Execute(ctx, StartSSOSignInInput{Flow: s.read(flow)}); err != nil {
			t.Fatal(err)
		}
		if progress, resumeErr := NewResumeSignIn(s.deps).Execute(ctx, out.FlowID); resumeErr != nil || progress.StepUp != stepUp {
			t.Errorf("resume = %+v %v, want step_up %v", progress, resumeErr, stepUp)
		}
		if _, err = NewSubmitPassword(s.deps).Execute(ctx, SubmitPasswordInput{Flow: s.read(flow), Password: "pw"}); err != nil {
			t.Fatal(err)
		}
		if s.kagi.ssoStarts[0].StepUp != stepUp || s.kagi.passwords[0].StepUp != stepUp {
			t.Errorf("step_up = %v: sso/start sent %v, password sent %v", stepUp, s.kagi.ssoStarts[0].StepUp, s.kagi.passwords[0].StepUp)
		}
	}
}

func TestTheProvidersReturnOpensTheSessionWhenNoSecondFactorIsAsked(t *testing.T) {
	tenant := ids.NewV7()
	s := newSignIn(tenant, ids.Nil)
	flowID, _ := s.startSSO(t, "")
	s.kagi.answer["sso/finish"] = domain.SignInStep{Code: "code-sso", TenantID: tenant}
	result, err := NewFinishSSOSignIn(s.deps).Execute(context.Background(), FinishSSOSignInInput{FlowID: flowID, State: "state-1", Code: "c"})
	if err != nil || result.Session == nil || result.ReturnTo != "/" || len(s.store.flows) != 0 {
		t.Fatalf("finish = %+v %v, flows = %d", result, err, len(s.store.flows))
	}
}

func TestAReturnWithoutTheFlowOrWithAnotherStateNeverReachesKagi(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	ctx := context.Background()
	flowID, flow := s.startSSO(t, "")
	finish := NewFinishSSOSignIn(s.deps)
	cases := map[string]struct {
		in   FinishSSOSignInInput
		want errs.Definition
	}{
		"no cookie":       {FinishSSOSignInInput{State: "state-1", Code: "c"}, domain.ErrSignInExpired},
		"unknown flow":    {FinishSSOSignInInput{FlowID: "other", State: "state-1", Code: "c"}, domain.ErrSignInExpired},
		"another state":   {FinishSSOSignInInput{FlowID: flowID, State: "state-2", Code: "c"}, domain.ErrLoginFailed},
		"no state at all": {FinishSSOSignInInput{FlowID: flowID, Code: "c"}, domain.ErrLoginFailed},
	}
	for name, c := range cases {
		if _, err := finish.Execute(ctx, c.in); !errs.HasCode(err, c.want) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if len(s.kagi.ssoFinishes) != 0 {
		t.Fatalf("Kagi was called: %+v", s.kagi.ssoFinishes)
	}
	if _, ok := s.store.flows[string(flow.IDHash)]; !ok {
		t.Fatal("a forged return ended the person's own sign-in")
	}

	if _, err := NewDiscoverSignIn(s.deps).Execute(ctx, DiscoverSignInInput{Flow: s.read(flow), Email: "ana@acme.test"}); err != nil {
		t.Fatal(err)
	}
	if _, err := finish.Execute(ctx, FinishSSOSignInInput{FlowID: flowID, State: "state-1", Code: "c"}); !errs.HasCode(err, domain.ErrSignInExpired) {
		t.Errorf("a flow typed again took the old state: %v", err)
	}
}

func TestARefusalOfKagiEndsTheFlow(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	flowID, _ := s.startSSO(t, "")
	s.kagi.refuse["sso/finish"] = errs.New(domain.ErrLoginFailed, "")
	_, err := NewFinishSSOSignIn(s.deps).Execute(context.Background(), FinishSSOSignInInput{FlowID: flowID, State: "state-1", Error: "access_denied"})
	if !errs.HasCode(err, domain.ErrLoginFailed) || len(s.store.flows) != 0 {
		t.Fatalf("err = %v, flows = %d", err, len(s.store.flows))
	}
	if s.kagi.ssoFinishes[0].Error != "access_denied" || s.kagi.ssoFinishes[0].Code != "" {
		t.Errorf("the provider's error did not reach Kagi's audit: %+v", s.kagi.ssoFinishes[0])
	}
}

func TestTheProviderNeedsTheEmailFirst(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	flow := s.start(t, "")
	if _, err := NewStartSSOSignIn(s.deps).Execute(context.Background(), StartSSOSignInInput{Flow: flow}); !errs.HasCode(err, domain.ErrSignInExpired) {
		t.Fatalf("err = %v", err)
	}
	if len(s.kagi.ssoStarts) != 0 {
		t.Fatal("Kagi was called")
	}
	if _, err := NewResumeSignIn(s.deps).Execute(context.Background(), ""); !errs.HasCode(err, domain.ErrSignInExpired) {
		t.Fatalf("resume without a cookie: %v", err)
	}
}
