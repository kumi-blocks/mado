//go:build integration

package integration

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

const (
	fakePasscode     = "123456"
	fakeRecoveryCode = "rec-1"
)

// fakePerson is someone Kagi knows by email, with a temporary password or not, and a TOTP enrolled or not.
type fakePerson struct {
	tenantID  ids.UUID
	subject   string
	password  string
	temporary bool
	enrolled  bool
	amr       []string
}

type fakeFlow struct {
	person    *fakePerson
	stage     string
	challenge string
	nonce     string
	jkt       string
	stepUp    bool
}

type signInClaims struct {
	jwt.Claims
	ClientIP  string `json:"client_ip"`
	UserAgent string `json:"user_agent"`
}

func (k *fakeKagi) addPerson(email string, p *fakePerson) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if p.amr == nil {
		p.amr = []string{"pwd", "otp", "mfa"}
	}
	k.people[email] = p
}

// readResetTokens answers the tokens of the reset links sent to the email.
func (k *fakeKagi) readResetTokens(email string) []string {
	k.mu.Lock()
	defer k.mu.Unlock()
	var tokens []string
	for token, to := range k.resets {
		if to == email {
			tokens = append(tokens, token)
		}
	}
	return tokens
}

func (k *fakeKagi) readClientIPs() []string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return slices.Clone(k.clientIPs)
}

func (k *fakeKagi) mountPasswordReset(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/sign-in/password-reset", k.withConsoleClient(func(w http.ResponseWriter, body map[string]string) {
		if _, ok := k.people[body["email"]]; ok {
			k.resets[ids.NewV7().String()] = body["email"]
		}
		w.WriteHeader(http.StatusAccepted)
	}))
	mux.HandleFunc("POST /v1/sign-in/password-reset/confirm", k.withConsoleClient(func(w http.ResponseWriter, body map[string]string) {
		email, ok := k.resets[body["reset_token"]]
		switch {
		case !ok:
			writeProblem(w, http.StatusUnauthorized, "KAGI-0031")
		case len(body["new_password"]) < 8:
			writeProblem(w, http.StatusBadRequest, "KAGI-0004")
		default:
			delete(k.resets, body["reset_token"])
			k.people[email].password = body["new_password"]
			w.WriteHeader(http.StatusNoContent)
		}
	}))
}

func (k *fakeKagi) invite(token, email string, p *fakePerson) {
	k.addPerson(email, p)
	k.mu.Lock()
	defer k.mu.Unlock()
	k.invitations[token] = email
}

func (k *fakeKagi) mountInvitation(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/sign-in/invitation/accept", k.withConsoleClient(func(w http.ResponseWriter, body map[string]string) {
		email, ok := k.invitations[body["invitation_token"]]
		switch {
		case !ok:
			writeProblem(w, http.StatusUnauthorized, "KAGI-0049")
		case len(body["new_password"]) < 8:
			writeProblem(w, http.StatusBadRequest, "KAGI-0004")
		default:
			delete(k.invitations, body["invitation_token"])
			k.people[email].password = body["new_password"]
			w.WriteHeader(http.StatusNoContent)
		}
	}))
}

// mountSignIn is Kagi's sign-in API for the console client: the order is the temporary password, then the TOTP
// enrollment, then the code (ADR 30, point 1).
func (k *fakeKagi) mountSignIn(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/sign-in/discover", k.withConsoleClient(func(w http.ResponseWriter, _ map[string]string) {
		writeJSON(w, http.StatusOK, map[string]any{"password": true, "sso": nil, "passkey": false, "password_reset": true})
	}))
	k.mountPasswordReset(mux)
	k.mountInvitation(mux)
	mux.HandleFunc("POST /v1/sign-in/password", k.withConsoleClient(func(w http.ResponseWriter, body map[string]string) {
		p, ok := k.people[body["email"]]
		if !ok || p.password != body["password"] || len(body["code_challenge"]) != 43 || len(body["dpop_jkt"]) != 43 {
			writeProblem(w, http.StatusUnauthorized, "KAGI-0014")
			return
		}
		flow := &fakeFlow{person: p, challenge: body["code_challenge"], nonce: body["nonce"], jkt: body["dpop_jkt"],
			stepUp: body["step_up"] == "true"}
		if k.mfaOff[p.tenantID] && !p.temporary && !flow.stepUp {
			k.issueCode(w, flow, nil)
			return
		}
		k.answerNext(w, flow, ids.NewV7().String())
	}))
	mux.HandleFunc("POST /v1/sign-in/password-change", k.withFlow("password_change", func(w http.ResponseWriter, f *fakeFlow, body map[string]string) {
		if len(body["new_password"]) < 8 {
			writeProblem(w, http.StatusBadRequest, "KAGI-0004")
			return
		}
		f.person.password, f.person.temporary = body["new_password"], false
		k.answerNext(w, f, "")
	}))
	mux.HandleFunc("POST /v1/sign-in/mfa/setup", k.withFlow("mfa_setup", func(w http.ResponseWriter, _ *fakeFlow, body map[string]string) {
		if body["type"] != "app" {
			writeProblem(w, http.StatusBadRequest, "KUMI-0001")
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"secret": "JBSWY3DPEHPK3PXP", "otpauth_url": "otpauth://totp/Kumi:ana?secret=JBSWY3DPEHPK3PXP&issuer=Kumi"})
	}))
	mux.HandleFunc("POST /v1/sign-in/mfa/confirm", k.withFlow("mfa_setup", func(w http.ResponseWriter, f *fakeFlow, body map[string]string) {
		if body["passcode"] != fakePasscode {
			writeProblem(w, http.StatusUnauthorized, "KAGI-0017")
			return
		}
		f.person.enrolled = true
		k.issueCode(w, f, []string{fakeRecoveryCode, "rec-2"})
	}))
	mux.HandleFunc("POST /v1/sign-in/mfa/verify", k.withFlow("mfa", func(w http.ResponseWriter, f *fakeFlow, body map[string]string) {
		if body["passcode"] != fakePasscode && body["recovery_code"] != fakeRecoveryCode {
			writeProblem(w, http.StatusUnauthorized, "KAGI-0017")
			return
		}
		k.issueCode(w, f, nil)
	}))
}

// withConsoleClient checks the assertion of the platform's console client and keeps the browser's IP it carries.
func (k *fakeKagi) withConsoleClient(next func(w http.ResponseWriter, body map[string]string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var claims signInClaims
		err := k.verifyAssertion(r.Header.Get("Kumi-Client-Assertion"), &claims)
		if err == nil {
			err = claims.Validate(jwt.Expected{Issuer: "console", Subject: "console", AnyAudience: jwt.Audience{k.server.URL}, Time: time.Now()})
		}
		if err != nil || claims.ClientIP == "" || claims.ID == "" {
			k.t.Errorf("sign-in assertion: %v %+v", err, claims)
			writeProblem(w, http.StatusUnauthorized, "KUMI-0002")
			return
		}
		var sent map[string]any
		if err = json.NewDecoder(r.Body).Decode(&sent); err != nil {
			writeProblem(w, http.StatusBadRequest, "KUMI-0001")
			return
		}
		body := make(map[string]string, len(sent))
		for name, value := range sent {
			body[name] = fmt.Sprint(value)
		}
		k.mu.Lock()
		defer k.mu.Unlock()
		k.clientIPs = append(k.clientIPs, claims.ClientIP)
		next(w, body)
	}
}

func (k *fakeKagi) withFlow(stage string, next func(w http.ResponseWriter, f *fakeFlow, body map[string]string)) http.HandlerFunc {
	return k.withConsoleClient(func(w http.ResponseWriter, body map[string]string) {
		f, ok := k.flows[body["flow_token"]]
		if !ok || f.stage != stage {
			writeProblem(w, http.StatusUnauthorized, "KAGI-0018")
			return
		}
		next(w, f, body)
	})
}

func (k *fakeKagi) answerNext(w http.ResponseWriter, f *fakeFlow, token string) {
	switch {
	case f.person.temporary:
		f.stage = "password_change"
	case !f.person.enrolled:
		f.stage = "mfa_setup"
	default:
		f.stage = "mfa"
	}
	answer := map[string]any{"next": f.stage, "methods": []string{"app"}}
	if token != "" {
		k.flows[token] = f
		answer["flow_token"] = token
	}
	writeJSON(w, http.StatusOK, answer)
}

func (k *fakeKagi) issueCode(w http.ResponseWriter, f *fakeFlow, recovery []string) {
	for token, flow := range k.flows {
		if flow == f {
			delete(k.flows, token)
		}
	}
	amr := f.person.amr
	if f.stepUp {
		amr = []string{"pwd", "otp", "mfa"}
	}
	code := ids.NewV7().String()
	k.codes[code] = grant{tenantID: f.person.tenantID, subject: f.person.subject, nonce: f.nonce, challenge: f.challenge, jkt: f.jkt,
		amr: amr}
	answer := map[string]any{"code": code, "client_id": f.person.tenantID.String() + ".console"}
	if recovery != nil {
		answer["recovery_codes"] = recovery
	}
	writeJSON(w, http.StatusOK, answer)
}

func writeProblem(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]any{"type": "https://kumi.dev/errors/" + code, "title": code, "status": status, "code": code})
}
