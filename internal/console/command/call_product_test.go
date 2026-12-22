package command

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type tokenStore struct {
	*memoryStore
	token domain.ProductToken
}

func (s tokenStore) GetProductToken(context.Context, []byte, string) (domain.ProductToken, bool, error) {
	return s.token, true, nil
}

type recordedUpstream struct {
	sent   int
	answer *http.Response
}

func (u *recordedUpstream) Send(context.Context, domain.ProductRequest, domain.ProductToken, *auth.ProofSigner) (*http.Response, error) {
	u.sent++
	if u.answer != nil {
		return u.answer, nil
	}
	return &http.Response{StatusCode: http.StatusCreated, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
}

func buildPolicyToken(t *testing.T, policy string) string {
	t.Helper()
	raw, err := json.Marshal(map[string]any{"kumi_mfa": policy})
	if err != nil {
		t.Fatal(err)
	}
	return "e30." + base64.RawURLEncoding.EncodeToString(raw) + ".sig"
}

func newCaller(t *testing.T, policy string, upstream *recordedUpstream) (*CallProduct, domain.Session) {
	t.Helper()
	key, err := auth.GenerateProofKey()
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := auth.EncodeProofKey(key)
	if err != nil {
		t.Fatal(err)
	}
	store := tokenStore{memoryStore: newMemoryStore(), token: domain.ProductToken{AccessToken: buildPolicyToken(t, policy),
		ExpiresAt: time.Now().Add(time.Hour)}}
	caller := NewCallProduct(CallProductDeps{UnitOfWork: store, Sessions: store, Upstream: upstream, Clock: clock.System(),
		Logger: slog.New(slog.DiscardHandler)})
	return caller, domain.Session{ProofKey: encoded, AMR: []string{"pwd"}}
}

func TestMoneyWithoutTheSecondFactorAsksForTheStepUpWhileTheTenantRequiresIt(t *testing.T) {
	upstream := &recordedUpstream{}
	caller, s := newCaller(t, "required", upstream)
	resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kura", MovesMoney: true, Operation: "kura.createTransaction"})
	closeBody(resp)
	if !errs.HasCode(err, domain.ErrStepUpRequired) || upstream.sent != 0 {
		t.Fatalf("err = %v, sent = %d", err, upstream.sent)
	}
}

func TestWithTheTenantsSecondFactorOffMoneyGoesWithoutAStepUp(t *testing.T) {
	upstream := &recordedUpstream{}
	caller, s := newCaller(t, "optional", upstream)
	resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kura", MovesMoney: true})
	closeBody(resp)
	if err != nil || resp.StatusCode != http.StatusCreated || upstream.sent != 1 {
		t.Fatalf("resp = %v, err = %v", resp, err)
	}
}

// With the policy off, a product that still asks for mfa is not a step-up the person can pass: signing in again would
// bring the same token back, so its answer goes to the browser as it is.
func TestWithTheSecondFactorOffTheProductsRefusalIsNotAStepUp(t *testing.T) {
	refusal := &http.Response{StatusCode: http.StatusUnauthorized, Body: io.NopCloser(strings.NewReader("{}")),
		Header: http.Header{"Www-Authenticate": {`DPoP error="insufficient_user_authentication"`}}}
	for policy, wantStepUp := range map[string]bool{"required": true, "optional": false} {
		caller, s := newCaller(t, policy, &recordedUpstream{answer: refusal})
		s.AMR = []string{"pwd", "mfa"}
		resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kura", MovesMoney: true})
		closeBody(resp)
		if wantStepUp != errs.HasCode(err, domain.ErrStepUpRequired) {
			t.Errorf("%s: err = %v", policy, err)
		}
		if !wantStepUp && (err != nil || resp.StatusCode != http.StatusUnauthorized) {
			t.Errorf("%s: resp = %v, err = %v", policy, resp, err)
		}
	}
}

// A challenge with max_age is solved by a sign-in that asks the second factor whatever the tenant's policy (ADR 40).
func TestAChallengeWithMaxAgeIsAStepUpAlsoWithTheSecondFactorOff(t *testing.T) {
	for _, policy := range []string{"required", "optional"} {
		refusal := &http.Response{StatusCode: http.StatusUnauthorized, Body: io.NopCloser(strings.NewReader("{}")),
			Header: http.Header{"Www-Authenticate": {`Bearer error="insufficient_user_authentication", max_age=600`}}}
		caller, s := newCaller(t, policy, &recordedUpstream{answer: refusal})
		s.AMR = []string{"pwd", "mfa"}
		resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kanri"})
		closeBody(resp)
		maxAge, ok := domain.ReadMaxAge(err)
		if !errs.HasCode(err, domain.ErrStepUpRequired) || !ok || maxAge != 10*time.Minute {
			t.Errorf("%s: err = %v, max_age = %v %v", policy, err, maxAge, ok)
		}
	}
}

func TestA401WithoutTheChallengeGoesBackAsItIs(t *testing.T) {
	refusal := &http.Response{StatusCode: http.StatusUnauthorized, Body: io.NopCloser(strings.NewReader("{}")),
		Header: http.Header{"Www-Authenticate": {`Bearer error="invalid_token", max_age=600`}}}
	caller, s := newCaller(t, "required", &recordedUpstream{answer: refusal})
	resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kanri"})
	closeBody(resp)
	if err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("resp = %v, err = %v", resp, err)
	}
}

// Every product enforces its own step_up marks, so the console sends the call and leaves the answer to it (ADR 40).
func TestTheProductDecidesOnItsStepUpMarks(t *testing.T) {
	refusal := &http.Response{StatusCode: http.StatusForbidden, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"code":"KAGI-0012"}`))}
	upstream := &recordedUpstream{answer: refusal}
	caller, s := newCaller(t, "required", upstream)
	resp, err := caller.CallProduct(context.Background(), s, domain.ProductRequest{Service: "kagi"})
	closeBody(resp)
	if err != nil || resp.StatusCode != http.StatusForbidden || upstream.sent != 1 {
		t.Fatalf("resp = %v, err = %v, sent = %d", resp, err, upstream.sent)
	}
}

func closeBody(resp *http.Response) {
	if resp != nil {
		_ = resp.Body.Close()
	}
}
