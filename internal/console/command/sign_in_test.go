package command

import (
	"context"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type memoryStore struct {
	flows    map[string]domain.SignInFlow
	sessions []domain.Session
}

func newMemoryStore() *memoryStore { return &memoryStore{flows: map[string]domain.SignInFlow{}} }

func (m *memoryStore) RunInTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

func (m *memoryStore) InsertSignInFlow(_ context.Context, f domain.SignInFlow) error {
	m.flows[string(f.IDHash)] = f
	return nil
}

func (m *memoryStore) GetSignInFlow(_ context.Context, idHash []byte) (domain.SignInFlow, bool, error) {
	f, ok := m.flows[string(idHash)]
	return f, ok, nil
}

func (m *memoryStore) UpdateSignInFlow(_ context.Context, f domain.SignInFlow) error {
	m.flows[string(f.IDHash)] = f
	return nil
}

func (m *memoryStore) DeleteSignInFlow(_ context.Context, idHash []byte) error {
	delete(m.flows, string(idHash))
	return nil
}

func (m *memoryStore) DeleteExpiredSignInFlows(context.Context, time.Time) (int64, error) {
	return 0, nil
}

func (m *memoryStore) InsertSession(_ context.Context, s domain.Session) error {
	m.sessions = append(m.sessions, s)
	return nil
}

func (m *memoryStore) GetSession(context.Context, []byte) (domain.Session, error) {
	return domain.Session{}, nil
}
func (m *memoryStore) LockSession(context.Context, []byte) (domain.Session, error) {
	return domain.Session{}, nil
}
func (m *memoryStore) UpdateRefreshToken(context.Context, []byte, string) error { return nil }
func (m *memoryStore) TouchSession(context.Context, []byte, time.Time) error    { return nil }
func (m *memoryStore) DeleteSession(context.Context, []byte) error              { return nil }
func (m *memoryStore) GetProductToken(context.Context, []byte, string) (domain.ProductToken, bool, error) {
	return domain.ProductToken{}, false, nil
}
func (m *memoryStore) SaveProductToken(context.Context, []byte, domain.ProductToken) error {
	return nil
}
func (m *memoryStore) DeleteExpired(context.Context, time.Time) (int64, error) { return 0, nil }

// fakeIdentity is Kagi's sign-in API: a temporary password, then the TOTP enrollment, then the code.
type fakeIdentity struct {
	tenant      ids.UUID
	calls       []string
	passwords   []domain.PasswordSignIn
	steps       []domain.FlowStep
	answer      map[string]domain.SignInStep
	refuse      map[string]error
	exchanged   []domain.CodeExchange
	nonces      []string
	resetEmails []string
	resets      []domain.PasswordReset
	accepts     []domain.InvitationAccept
	recoveries  []domain.RecoveryAccept
	ssoStarts   []domain.SSOStart
	ssoFinishes []domain.SSOFinish
}

func newFakeIdentity(tenant ids.UUID) *fakeIdentity {
	return &fakeIdentity{tenant: tenant, refuse: map[string]error{}, answer: map[string]domain.SignInStep{
		"password":        {Next: domain.StagePasswordChange, FlowToken: "flow-1"},
		"password-change": {Next: domain.StageMFASetup, Methods: []string{"app"}},
		"mfa/confirm":     {Code: "code-1", TenantID: tenant, RecoveryCodes: []string{"r-1", "r-2"}},
		"mfa/verify":      {Code: "code-2", TenantID: tenant},
		"sso/finish":      {Next: domain.StageMFASetup, FlowToken: "flow-sso-2", Methods: []string{"app"}},
	}}
}

func (f *fakeIdentity) record(name string) (domain.SignInStep, error) {
	f.calls = append(f.calls, name)
	if err := f.refuse[name]; err != nil {
		return domain.SignInStep{}, err
	}
	return f.answer[name], nil
}

func (f *fakeIdentity) DiscoverSignIn(context.Context, domain.SignInClient, string) (domain.SignInMethods, error) {
	f.calls = append(f.calls, "discover")
	return domain.SignInMethods{Password: true}, nil
}

func (f *fakeIdentity) SignInWithPassword(_ context.Context, r domain.PasswordSignIn) (domain.SignInStep, error) {
	f.passwords = append(f.passwords, r)
	return f.record("password")
}

func (f *fakeIdentity) ChangeSignInPassword(_ context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	f.steps = append(f.steps, r)
	return f.record("password-change")
}

func (f *fakeIdentity) StartMFASetup(_ context.Context, r domain.FlowStep) (domain.MFASetup, error) {
	f.steps = append(f.steps, r)
	if _, err := f.record("mfa/setup"); err != nil {
		return domain.MFASetup{}, err
	}
	return domain.MFASetup{Secret: "SECRET", OTPAuthURL: "otpauth://totp/Kumi:ana?secret=SECRET"}, nil
}

func (f *fakeIdentity) ConfirmMFASetup(_ context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	f.steps = append(f.steps, r)
	return f.record("mfa/confirm")
}

func (f *fakeIdentity) VerifySignInMFA(_ context.Context, r domain.FlowStep) (domain.SignInStep, error) {
	f.steps = append(f.steps, r)
	return f.record("mfa/verify")
}

func (f *fakeIdentity) StartSSOSignIn(_ context.Context, r domain.SSOStart) (domain.SSORedirect, error) {
	f.ssoStarts = append(f.ssoStarts, r)
	if _, err := f.record("sso/start"); err != nil {
		return domain.SSORedirect{}, err
	}
	return domain.SSORedirect{AuthorizeURL: "https://idp.acme.test/authorize?state=state-1", FlowToken: "flow-sso", State: "state-1"}, nil
}

func (f *fakeIdentity) FinishSSOSignIn(_ context.Context, r domain.SSOFinish) (domain.SignInStep, error) {
	f.ssoFinishes = append(f.ssoFinishes, r)
	return f.record("sso/finish")
}

func (f *fakeIdentity) RequestPasswordReset(_ context.Context, _ domain.SignInClient, email string) error {
	f.resetEmails = append(f.resetEmails, email)
	_, err := f.record("password-reset")
	return err
}

func (f *fakeIdentity) ConfirmPasswordReset(_ context.Context, r domain.PasswordReset) error {
	f.resets = append(f.resets, r)
	_, err := f.record("password-reset/confirm")
	return err
}

func (f *fakeIdentity) AcceptInvitation(_ context.Context, r domain.InvitationAccept) error {
	f.accepts = append(f.accepts, r)
	_, err := f.record("invitation/accept")
	return err
}

func (f *fakeIdentity) AcceptRecovery(_ context.Context, r domain.RecoveryAccept) error {
	f.recoveries = append(f.recoveries, r)
	_, err := f.record("recovery/accept")
	return err
}

func (f *fakeIdentity) ExchangeCode(_ context.Context, c domain.CodeExchange) (domain.TokenSet, error) {
	f.exchanged = append(f.exchanged, c)
	return domain.TokenSet{AccessToken: "access", RefreshToken: "refresh", IDToken: "id"}, nil
}

func (f *fakeIdentity) RefreshToken(context.Context, domain.RefreshRequest) (domain.TokenSet, error) {
	return domain.TokenSet{}, nil
}

func (f *fakeIdentity) RevokeToken(context.Context, ids.UUID, string) error { return nil }

func (f *fakeIdentity) VerifyIdentity(_ context.Context, _ domain.TokenSet, tenantID ids.UUID, nonce string) (domain.Identity, error) {
	f.nonces = append(f.nonces, nonce)
	return domain.Identity{Subject: "ana", TenantID: tenantID, Name: "Ana", AMR: []string{"pwd", "otp", "mfa"}}, nil
}

type signIn struct {
	deps  LoginDeps
	store *memoryStore
	kagi  *fakeIdentity
}

func newSignIn(tenant, platform ids.UUID) signIn {
	store, kagi := newMemoryStore(), newFakeIdentity(tenant)
	deps := LoginDeps{UnitOfWork: store, Flows: store, Sessions: store, Identity: kagi, Clock: clock.System(),
		Logger: slog.New(slog.DiscardHandler), PlatformTenantID: platform}
	return signIn{deps: deps, store: store, kagi: kagi}
}

func (s signIn) start(t *testing.T, returnTo string) domain.SignInFlow {
	t.Helper()
	out, err := NewStartSignIn(s.deps).Execute(context.Background(), StartSignInInput{ReturnTo: returnTo})
	if err != nil {
		t.Fatal(err)
	}
	flow, ok := s.store.flows[string(domain.HashSecret(out.FlowID))]
	if !ok || flow.CSRFToken != out.CSRFToken || flow.Stage != domain.StageEmail {
		t.Fatalf("flow = %+v", flow)
	}
	return flow
}

func (s signIn) read(flow domain.SignInFlow) domain.SignInFlow {
	return s.store.flows[string(flow.IDHash)]
}

func TestATemporaryPasswordIsChangedBeforeTheTOTPIsEnrolled(t *testing.T) {
	tenant := ids.NewV7()
	s := newSignIn(tenant, ids.NewV7())
	ctx, client := context.Background(), domain.SignInClient{IP: "203.0.113.9", UserAgent: "browser"}
	flow := s.start(t, "/ledger")

	if _, err := NewDiscoverSignIn(s.deps).Execute(ctx, DiscoverSignInInput{Flow: flow, Client: client, Email: " ana@acme.test "}); err != nil {
		t.Fatal(err)
	}
	flow = s.read(flow)
	result, err := NewSubmitPassword(s.deps).Execute(ctx, SubmitPasswordInput{Flow: flow, Client: client, Password: "temporary"})
	if err != nil || result.Next != domain.StagePasswordChange || result.Session != nil {
		t.Fatalf("password = %+v %v", result, err)
	}
	checkPasswordSent(t, s.kagi.passwords[0], flow, client)
	flow = s.read(flow)
	if flow.Stage != domain.StagePasswordChange || flow.FlowToken != "flow-1" {
		t.Fatalf("flow after the password = %+v", flow)
	}

	result, err = NewChangePassword(s.deps).Execute(ctx, FlowStepInput{Flow: flow, Client: client, NewPassword: "new"})
	if err != nil || result.Next != domain.StageMFASetup {
		t.Fatalf("change = %+v %v", result, err)
	}
	if flow = s.read(flow); flow.FlowToken != "flow-1" {
		t.Errorf("an answer without a flow token dropped it: %+v", flow)
	}
	if setup, setupErr := NewSetUpMFA(s.deps).Execute(ctx, FlowStepInput{Flow: flow, Client: client}); setupErr != nil || setup.OTPAuthURL == "" {
		t.Fatalf("setup = %+v %v", setup, setupErr)
	}
	result, err = NewConfirmMFA(s.deps).Execute(ctx, FlowStepInput{Flow: s.read(flow), Client: client, Passcode: " 123456 "})
	if err != nil {
		t.Fatal(err)
	}
	checkSignedIn(t, s, result, tenant)
	checkSentToKagi(t, s, flow, tenant, client)
}

func checkPasswordSent(t *testing.T, sent domain.PasswordSignIn, flow domain.SignInFlow, client domain.SignInClient) {
	t.Helper()
	if sent.Email != "ana@acme.test" || sent.CodeChallenge != domain.BuildCodeChallenge(flow.CodeVerifier) || sent.Nonce != flow.Nonce ||
		sent.Client != client || len(sent.DPoPJkt) != 43 || sent.DPoPJkt != flow.ProofKeyThumbprint {
		t.Errorf("password sent to Kagi = %+v", sent)
	}
}

func checkSignedIn(t *testing.T, s signIn, result SignInResult, tenant ids.UUID) {
	t.Helper()
	if result.Next != domain.StageDone || result.Session == nil || result.ReturnTo != "/ledger" ||
		!slices.Equal(result.RecoveryCodes, []string{"r-1", "r-2"}) {
		t.Fatalf("confirm = %+v", result)
	}
	session := s.store.sessions[0]
	if session.TenantID != tenant || session.Area != domain.AreaTenant || session.Email != "ana@acme.test" || !session.HasMFA() ||
		session.ID == "" || session.RefreshToken != "refresh" {
		t.Errorf("session = %+v", session)
	}
	if len(s.store.flows) != 0 {
		t.Error("the flow survived the end of the sign-in")
	}
}

func checkSentToKagi(t *testing.T, s signIn, flow domain.SignInFlow, tenant ids.UUID, client domain.SignInClient) {
	t.Helper()
	if x := s.kagi.exchanged[0]; x.TenantID != tenant || x.Code != "code-1" || x.CodeVerifier != flow.CodeVerifier || x.Proof == nil ||
		x.Proof.ReadThumbprint() != flow.ProofKeyThumbprint {
		t.Errorf("exchange = %+v, want the proof of the flow's key %s", x, flow.ProofKeyThumbprint)
	}
	if session := s.store.sessions[0]; session.ProofKeyThumbprint != flow.ProofKeyThumbprint || string(session.ProofKey) != string(flow.ProofKey) {
		t.Errorf("the session keeps the key %s, not the one the code is bound to", session.ProofKeyThumbprint)
	}
	if s.kagi.nonces[0] != flow.Nonce {
		t.Errorf("ID token checked against nonce %q", s.kagi.nonces[0])
	}
	for _, step := range s.kagi.steps {
		if step.FlowToken != "flow-1" || step.Client != client {
			t.Errorf("step sent to Kagi = %+v", step)
		}
	}
	if s.kagi.steps[2].Passcode != "123456" {
		t.Errorf("passcode = %q", s.kagi.steps[2].Passcode)
	}
}

func TestAStepOutOfOrderNeverReachesKagi(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	ctx := context.Background()
	flow := s.start(t, "")
	cases := map[string]func() error{
		"the password before the email": func() error {
			_, err := NewSubmitPassword(s.deps).Execute(ctx, SubmitPasswordInput{Flow: flow, Password: "x"})
			return err
		},
		"the change before the password": func() error {
			_, err := NewChangePassword(s.deps).Execute(ctx, FlowStepInput{Flow: flow, NewPassword: "x"})
			return err
		},
		"the setup before the password": func() error {
			_, err := NewSetUpMFA(s.deps).Execute(ctx, FlowStepInput{Flow: flow})
			return err
		},
		"the code before the password": func() error {
			_, err := NewVerifyMFA(s.deps).Execute(ctx, FlowStepInput{Flow: flow, Passcode: "1"})
			return err
		},
	}
	for name, run := range cases {
		if err := run(); !errs.HasCode(err, domain.ErrSignInExpired) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if len(s.kagi.calls) != 0 {
		t.Fatalf("Kagi was called: %v", s.kagi.calls)
	}
}

func TestTheSecondFactorTakesEitherTheCodeOrARecoveryCode(t *testing.T) {
	platform := ids.NewV7()
	s := newSignIn(platform, platform)
	ctx := context.Background()
	flow := s.start(t, "")
	flow.Stage, flow.FlowToken, flow.Email = domain.StageMFA, "flow-9", "op@kumi.test"
	s.store.flows[string(flow.IDHash)] = flow
	verify := NewVerifyMFA(s.deps)
	for _, in := range []FlowStepInput{{Flow: flow}, {Flow: flow, Passcode: "1", RecoveryCode: "r"}} {
		if _, err := verify.Execute(ctx, in); !errs.HasCode(err, domain.ErrMFAFailed) {
			t.Errorf("%+v: err = %v", in, err)
		}
	}
	result, err := verify.Execute(ctx, FlowStepInput{Flow: flow, RecoveryCode: "r-1"})
	if err != nil || result.Session == nil || result.Session.Area != domain.AreaPlatform {
		t.Fatalf("recovery = %+v %v", result, err)
	}
	if s.kagi.steps[0].RecoveryCode != "r-1" || s.kagi.steps[0].Passcode != "" {
		t.Errorf("sent = %+v", s.kagi.steps[0])
	}
}

func TestAFlowKagiNoLongerKnowsIsForgotten(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	flow := s.start(t, "")
	flow.Stage, flow.FlowToken = domain.StageMFA, "flow-1"
	s.store.flows[string(flow.IDHash)] = flow
	s.kagi.refuse["mfa/verify"] = errs.New(domain.ErrSignInExpired, "")
	_, err := NewVerifyMFA(s.deps).Execute(context.Background(), FlowStepInput{Flow: flow, Passcode: "123456"})
	if !errs.HasCode(err, domain.ErrSignInExpired) || len(s.store.flows) != 0 {
		t.Fatalf("err = %v, flows = %v", err, s.store.flows)
	}

	flow = s.start(t, "")
	flow.Stage, flow.FlowToken = domain.StageMFA, "flow-1"
	s.store.flows[string(flow.IDHash)] = flow
	s.kagi.refuse["mfa/verify"] = errs.New(domain.ErrMFAFailed, "")
	if _, err = NewVerifyMFA(s.deps).Execute(context.Background(), FlowStepInput{Flow: flow, Passcode: "000000"}); !errs.HasCode(err, domain.ErrMFAFailed) {
		t.Fatalf("err = %v", err)
	}
	if _, ok := s.store.flows[string(flow.IDHash)]; !ok {
		t.Error("a wrong code ended the flow, so the person could not try again")
	}
}

func TestTheSignInRefusesWhatKagiShouldNeverAnswer(t *testing.T) {
	s := newSignIn(ids.NewV7(), ids.Nil)
	ctx := context.Background()
	flow := s.start(t, "")
	if _, err := NewDiscoverSignIn(s.deps).Execute(ctx, DiscoverSignInInput{Flow: flow, Email: "not an email"}); !errs.HasCode(err, domain.ErrLoginFailed) {
		t.Errorf("bad email: %v", err)
	}
	if _, err := NewStartSignIn(s.deps).Execute(ctx, StartSignInInput{ReturnTo: "https://evil.test"}); !errs.HasCode(err, domain.ErrInvalidReturnTo) {
		t.Errorf("open redirect: %v", err)
	}
	flow.Email, flow.Stage = "ana@acme.test", domain.StagePassword
	s.kagi.answer["password"] = domain.SignInStep{Next: "choose_tenant", FlowToken: "f"}
	if _, err := NewSubmitPassword(s.deps).Execute(ctx, SubmitPasswordInput{Flow: flow, Password: "x"}); !errs.HasCode(err, domain.ErrProductUnavailable) {
		t.Errorf("unknown step: %v", err)
	}
	s.kagi.answer["password"] = domain.SignInStep{Code: "c"}
	if _, err := NewSubmitPassword(s.deps).Execute(ctx, SubmitPasswordInput{Flow: flow, Password: "x"}); !errs.HasCode(err, domain.ErrLoginFailed) {
		t.Errorf("code without a tenant: %v", err)
	}
	if len(s.store.sessions) != 0 {
		t.Fatal("a session was opened")
	}
}
