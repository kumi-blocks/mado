package kagi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type signInCall struct {
	path   string
	body   map[string]any
	claims map[string]any
}

func startSignInAPI(t *testing.T, answer func(path string) (int, any)) (*Client, *[]signInCall) {
	t.Helper()
	k, _ := keystest.NewKeys(t, "mado-sessions")
	var calls []signInCall
	var client *Client
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == discoveryPath {
			writeDiscovery(w, "http://"+r.Host)
			return
		}
		call := signInCall{path: r.URL.Path}
		_ = json.NewDecoder(r.Body).Decode(&call.body)
		set, err := client.ListClientKeys(r.Context())
		if err != nil {
			t.Error(err)
		}
		parsed, err := jwt.ParseSigned(r.Header.Get("Kumi-Client-Assertion"), []jose.SignatureAlgorithm{jose.ES256})
		if err != nil {
			t.Errorf("assertion: %v", err)
		} else if found := set.Key(parsed.Headers[0].KeyID); len(found) != 1 || parsed.Claims(found[0].Key, &call.claims) != nil {
			t.Errorf("the assertion is not signed by the console ring")
		}
		calls = append(calls, call)
		status, body := answer(r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(server.Close)
	client = NewClient(Config{Issuer: server.URL, ClientRing: "mado-client"}, "https://console.test", server.URL, k.Signer(), clock.System())
	if err := client.EnsureClientKey(context.Background()); err != nil {
		t.Fatal(err)
	}
	return client, &calls
}

func TestTheSignInCallsKagiAsTheConsoleClientWithTheBrowserInTheAssertion(t *testing.T) {
	tenant := ids.NewV7()
	client, calls := startSignInAPI(t, func(path string) (int, any) {
		switch path {
		case pathDiscover:
			return http.StatusOK, map[string]any{"password": true, "sso": nil, "passkey": false}
		case pathPassword:
			return http.StatusOK, map[string]any{"next": "mfa_setup", "flow_token": "flow-1", "methods": []string{"app"}}
		case pathMFASetup:
			return http.StatusOK, map[string]any{"secret": "S", "otpauth_url": "otpauth://totp/x?secret=S"}
		default:
			return http.StatusOK, map[string]any{"code": "code-1", "client_id": tenant.String() + ".console", "recovery_codes": []string{"r"}}
		}
	})
	ctx, browser := context.Background(), domain.SignInClient{IP: "203.0.113.9", UserAgent: "Firefox"}
	methods, err := client.DiscoverSignIn(ctx, browser, "ana@acme.test")
	if err != nil || !methods.Password || methods.SSO != nil {
		t.Fatalf("discover = %+v %v", methods, err)
	}
	step, err := client.SignInWithPassword(ctx, domain.PasswordSignIn{Client: browser, Email: "ana@acme.test", Password: "pw",
		CodeChallenge: "challenge", Nonce: "nonce", DPoPJkt: "jkt"})
	if err != nil || step.Next != domain.StageMFASetup || step.FlowToken != "flow-1" {
		t.Fatalf("password = %+v %v", step, err)
	}
	if setup, setupErr := client.StartMFASetup(ctx, domain.FlowStep{Client: browser, FlowToken: "flow-1"}); setupErr != nil || setup.Secret != "S" {
		t.Fatalf("setup = %+v %v", setup, setupErr)
	}
	step, err = client.ConfirmMFASetup(ctx, domain.FlowStep{Client: browser, FlowToken: "flow-1", Passcode: "123456"})
	if err != nil || step.TenantID != tenant || len(step.RecoveryCodes) != 1 {
		t.Fatalf("confirm = %+v %v", step, err)
	}

	checkSignInCalls(t, *calls, []map[string]any{
		{"email": "ana@acme.test"},
		{"email": "ana@acme.test", "password": "pw", "code_challenge": "challenge", "nonce": "nonce", "dpop_jkt": "jkt"},
		{"flow_token": "flow-1", "type": "app"},
		{"flow_token": "flow-1", "passcode": "123456"},
	})
}

func checkSignInCalls(t *testing.T, calls []signInCall, want []map[string]any) {
	t.Helper()
	for i, call := range calls {
		if got := toJSON(t, call.body); got != toJSON(t, want[i]) {
			t.Errorf("%s body = %s, want %s", call.path, got, toJSON(t, want[i]))
		}
		c := call.claims
		if c["iss"] != "console" || c["sub"] != "console" || fmt.Sprint(c["aud"]) != "[https://kagi.test]" || c["client_ip"] != "203.0.113.9" || c["user_agent"] != "Firefox" || c["jti"] == "" {
			t.Errorf("%s claims = %v", call.path, c)
		}
		if exp, iat := c["exp"].(float64), c["iat"].(float64); exp-iat > time.Minute.Seconds() {
			t.Errorf("%s assertion lives %v s", call.path, exp-iat)
		}
	}
}

func writeDiscovery(w http.ResponseWriter, origin string) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = fmt.Fprintf(w, `{"issuer":"https://kagi.test","token_endpoint":%q,"jwks_uri":%q}`, origin+"/token", origin+"/jwks")
}

func toJSON(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestKagiRefusalsReadAsTheConsoleCodes(t *testing.T) {
	cases := []struct {
		status int
		code   string
		want   errs.Definition
	}{
		{http.StatusUnauthorized, "KAGI-0014", domain.ErrLoginFailed},
		{http.StatusForbidden, "KAGI-0015", domain.ErrPasswordExpired},
		{http.StatusTooManyRequests, "KAGI-0016", domain.ErrSignInLocked},
		{http.StatusTooManyRequests, "KUMI-0010", domain.ErrSignInLocked},
		{http.StatusUnauthorized, "KAGI-0017", domain.ErrMFAFailed},
		{http.StatusUnauthorized, "KAGI-0057", domain.ErrMFACodeUsed},
		{http.StatusUnauthorized, "KAGI-0018", domain.ErrSignInExpired},
		{http.StatusUnauthorized, "KUMI-0002", domain.ErrProductUnavailable},
		{http.StatusTooManyRequests, "KUMI-0012", domain.ErrProductUnavailable},
		{http.StatusForbidden, "KAGI-0019", domain.ErrTenantUnavailable},
		{http.StatusBadRequest, "KAGI-0004", domain.ErrPasswordRejected},
		{http.StatusBadRequest, "KUMI-0001", domain.ErrLoginFailed},
		{http.StatusNotFound, "", domain.ErrProductUnavailable},
		{http.StatusBadGateway, "", domain.ErrProductUnavailable},
	}
	for _, c := range cases {
		client, _ := startSignInAPI(t, func(string) (int, any) {
			return c.status, map[string]any{"code": c.code, "detail": "the password of ana was wrong"}
		})
		_, err := client.SignInWithPassword(context.Background(), domain.PasswordSignIn{Email: "ana@acme.test", Password: "pw"})
		if !errs.HasCode(err, c.want) {
			t.Errorf("%d %s: err = %v, want %s", c.status, c.code, err, c.want.Code)
		}
		if kerr, ok := errs.As(err); ok && kerr.Detail() != "" && c.want.Status < 500 {
			t.Errorf("%d %s: Kagi's detail reached the console: %q", c.status, c.code, kerr.Detail())
		}
	}
}

func TestACodeForAnythingButAConsoleAppIsRefused(t *testing.T) {
	client, _ := startSignInAPI(t, func(string) (int, any) {
		return http.StatusOK, map[string]any{"code": "c", "client_id": ids.NewV7().String() + ".admin"}
	})
	if _, err := client.VerifySignInMFA(context.Background(), domain.FlowStep{FlowToken: "f", Passcode: "1"}); !errs.HasCode(err, domain.ErrLoginFailed) {
		t.Fatalf("err = %v", err)
	}
}

func TestThePasswordResetCallsKagiWithTheBrowserInTheAssertion(t *testing.T) {
	client, calls := startSignInAPI(t, func(path string) (int, any) {
		if path == pathDiscover {
			return http.StatusOK, map[string]any{"password": true, "passkey": false, "password_reset": true}
		}
		return http.StatusAccepted, nil
	})
	ctx, browser := context.Background(), domain.SignInClient{IP: "203.0.113.9", UserAgent: "Firefox"}
	if methods, err := client.DiscoverSignIn(ctx, browser, "ana@acme.test"); err != nil || !methods.PasswordReset {
		t.Fatalf("discover = %+v %v", methods, err)
	}
	if err := client.RequestPasswordReset(ctx, browser, "ana@acme.test"); err != nil {
		t.Fatal(err)
	}
	if err := client.ConfirmPasswordReset(ctx, domain.PasswordReset{Client: browser, Token: "tok", NewPassword: "new pw"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[1].path != pathPasswordReset || (*calls)[2].path != pathResetConfirm {
		t.Fatalf("calls = %+v", *calls)
	}
	checkSignInCalls(t, *calls, []map[string]any{
		{"email": "ana@acme.test"},
		{"email": "ana@acme.test"},
		{"reset_token": "tok", "new_password": "new pw"},
	})
}

func TestAUsedResetLinkReadsAsExpired(t *testing.T) {
	client, _ := startSignInAPI(t, func(string) (int, any) {
		return http.StatusUnauthorized, map[string]any{"code": "KAGI-0031"}
	})
	err := client.ConfirmPasswordReset(context.Background(), domain.PasswordReset{Token: "tok", NewPassword: "pw"})
	if !errs.HasCode(err, domain.ErrResetLinkExpired) {
		t.Fatalf("err = %v", err)
	}
}

func TestTheInvitationCallsKagiWithTheBrowserInTheAssertion(t *testing.T) {
	client, calls := startSignInAPI(t, func(string) (int, any) { return http.StatusNoContent, nil })
	browser := domain.SignInClient{IP: "203.0.113.9", UserAgent: "Firefox"}
	if err := client.AcceptInvitation(context.Background(), domain.InvitationAccept{Client: browser, Token: "tok", NewPassword: "new pw"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[0].path != pathInvitation {
		t.Fatalf("calls = %+v", *calls)
	}
	checkSignInCalls(t, *calls, []map[string]any{{"invitation_token": "tok", "new_password": "new pw"}})
}

func TestAnInvitationKagiRefusesSaysWhy(t *testing.T) {
	for code, want := range map[string]errs.Definition{
		"KAGI-0049": domain.ErrInvitationExpired, "KAGI-0020": domain.ErrInvitationTaken, "KUMI-0006": domain.ErrInvitationTaken,
		"KAGI-0004": domain.ErrPasswordRejected,
	} {
		client, _ := startSignInAPI(t, func(string) (int, any) { return http.StatusConflict, map[string]any{"code": code} })
		err := client.AcceptInvitation(context.Background(), domain.InvitationAccept{Token: "tok", NewPassword: "pw"})
		if !errs.HasCode(err, want) {
			t.Errorf("%s reads as %v", code, err)
		}
	}
}

func TestTheRecoveryCallsKagiAndItsRefusalSaysWhy(t *testing.T) {
	client, calls := startSignInAPI(t, func(string) (int, any) { return http.StatusNoContent, nil })
	if err := client.AcceptRecovery(context.Background(), domain.RecoveryAccept{Token: "tok", NewPassword: "new pw"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[0].path != pathRecovery {
		t.Fatalf("calls = %+v", *calls)
	}
	for code, want := range map[string]errs.Definition{"KAGI-0055": domain.ErrRecoveryWaiting, "KAGI-0056": domain.ErrRecoveryExpired} {
		client, _ = startSignInAPI(t, func(string) (int, any) { return http.StatusConflict, map[string]any{"code": code} })
		if err := client.AcceptRecovery(context.Background(), domain.RecoveryAccept{Token: "tok", NewPassword: "pw"}); !errs.HasCode(err, want) {
			t.Errorf("%s reads as %v", code, err)
		}
	}
}

func TestTheSSOSignInCallsKagiWithTheConsolesKeysAndTheProvidersAnswer(t *testing.T) {
	tenant := ids.NewV7()
	authorizeURL := "https://idp.acme.test/authorize?state=s"
	client, calls := startSignInAPI(t, func(path string) (int, any) {
		if path == pathSSOStart {
			return http.StatusOK, map[string]any{"authorize_url": authorizeURL, "flow_token": "flow-1", "state": "s"}
		}
		return http.StatusOK, map[string]any{"next": "done", "code": "code-1", "client_id": tenant.String() + ".console"}
	})
	ctx, browser := context.Background(), domain.SignInClient{IP: "203.0.113.9", UserAgent: "Firefox"}
	redirect, err := client.StartSSOSignIn(ctx, domain.SSOStart{Client: browser, Email: "ana@acme.test", CodeChallenge: "challenge",
		Nonce: "nonce", DPoPJkt: "jkt"})
	if err != nil || redirect != (domain.SSORedirect{AuthorizeURL: authorizeURL, FlowToken: "flow-1", State: "s"}) {
		t.Fatalf("start = %+v %v", redirect, err)
	}
	step, err := client.FinishSSOSignIn(ctx, domain.SSOFinish{Client: browser, FlowToken: "flow-1", State: "s", Code: "idp-code"})
	if err != nil || step.TenantID != tenant || step.Code != "code-1" {
		t.Fatalf("finish = %+v %v", step, err)
	}
	if (*calls)[0].path != pathSSOStart || (*calls)[1].path != pathSSOFinish {
		t.Fatalf("calls = %+v", *calls)
	}
	checkSignInCalls(t, *calls, []map[string]any{
		{"email": "ana@acme.test", "code_challenge": "challenge", "nonce": "nonce", "dpop_jkt": "jkt"},
		{"flow_token": "flow-1", "state": "s", "code": "idp-code"},
	})
}

func TestTheSSOStartRefusesAnAddressTheBrowserShouldNotGoTo(t *testing.T) {
	for _, answer := range []map[string]any{
		{"authorize_url": "javascript:alert(1)", "flow_token": "f", "state": "s"},
		{"authorize_url": "https://idp.acme.test/authorize", "flow_token": "", "state": "s"},
	} {
		client, _ := startSignInAPI(t, func(string) (int, any) { return http.StatusOK, answer })
		if _, err := client.StartSSOSignIn(context.Background(), domain.SSOStart{Email: "ana@acme.test"}); !errs.HasCode(err, domain.ErrProductUnavailable) {
			t.Errorf("%v: err = %v", answer, err)
		}
	}
	client, _ := startSignInAPI(t, func(string) (int, any) { return http.StatusConflict, map[string]any{"code": "KAGI-0043"} })
	if _, err := client.StartSSOSignIn(context.Background(), domain.SSOStart{Email: "ana@other.test"}); !errs.HasCode(err, domain.ErrSSOUnavailable) {
		t.Errorf("a domain without SSO: %v", err)
	}
}

func TestAStepUpSignInSendsStepUpToKagi(t *testing.T) {
	client, calls := startSignInAPI(t, func(path string) (int, any) {
		if path == pathSSOStart {
			return http.StatusOK, map[string]any{"authorize_url": "https://idp.acme.test/authorize", "flow_token": "f", "state": "s"}
		}
		return http.StatusOK, map[string]any{"next": "mfa", "flow_token": "flow-1"}
	})
	ctx, browser := context.Background(), domain.SignInClient{IP: "203.0.113.9", UserAgent: "Firefox"}
	if _, err := client.SignInWithPassword(ctx, domain.PasswordSignIn{Client: browser, Email: "ana@acme.test", Password: "pw", StepUp: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := client.StartSSOSignIn(ctx, domain.SSOStart{Client: browser, Email: "ana@acme.test", StepUp: true}); err != nil {
		t.Fatal(err)
	}
	checkSignInCalls(t, *calls, []map[string]any{
		{"email": "ana@acme.test", "password": "pw", "code_challenge": "", "nonce": "", "dpop_jkt": "", "step_up": true},
		{"email": "ana@acme.test", "code_challenge": "", "nonce": "", "dpop_jkt": "", "step_up": true},
	})
}
