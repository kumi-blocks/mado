package kagi

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const (
	onboardingAppName = "console onboarding"
	onboardingScopes  = "kagi:users:write kagi:apps:write"
)

// People creates a person in a customer tenant for a platform operator. Kagi has no platform call for that yet, so
// it goes through a temporary admin app of the tenant, deleted at the end (ADR 24, section 13.6).
type People struct {
	client *Client
	apiURL string
}

func NewPeople(client *Client, apiURL string) *People {
	return &People{client: client, apiURL: strings.TrimSuffix(apiURL, "/")}
}

type createdApp struct {
	AppID        string `json:"app_id"`
	ClientID     string `json:"client_id"`
	ClientSecret string `json:"client_secret"`
}

func (p *People) CreateTenantPerson(ctx context.Context, operator domain.ProductToken, proof *auth.ProofSigner, person domain.ClientPerson) error {
	var app createdApp
	path := "/v1/tenants/" + person.TenantID.String() + "/admin-apps"
	if err := p.sendAsOperator(ctx, operator, proof, path, map[string]string{"name": onboardingAppName}, &app); err != nil {
		return err
	}
	if app.ClientID == "" || app.ClientSecret == "" {
		return errs.New(domain.ErrProductUnavailable, "Kagi created the onboarding app without its credentials")
	}
	token, err := p.issueAppToken(ctx, app.ClientID, app.ClientSecret)
	if err != nil {
		return err
	}
	body := map[string]any{"username": person.Username, "display_name": person.DisplayName, "email": person.Email,
		"password": person.Password, "profiles": []string{person.Profile}}
	createErr := p.sendAsApp(ctx, token, http.MethodPost, "/v1/users", body)
	return errors.Join(createErr, p.deleteApp(ctx, token, app))
}

func (p *People) deleteApp(ctx context.Context, token string, app createdApp) error {
	appID := app.AppID
	if appID == "" {
		appID = app.ClientID[strings.LastIndex(app.ClientID, ".")+1:]
	}
	if err := p.sendAsApp(ctx, token, http.MethodDelete, "/v1/apps/"+url.PathEscape(appID), nil); err != nil {
		return fmt.Errorf("delete the onboarding app %s: %w", app.ClientID, err)
	}
	return nil
}

func (p *People) sendAsOperator(ctx context.Context, operator domain.ProductToken, proof *auth.ProofSigner, path string, body, out any) error {
	target := p.apiURL + path
	req, err := buildJSONRequest(ctx, http.MethodPost, target, body)
	if err != nil {
		return err
	}
	dpop, err := proof.SignProof(http.MethodPost, target, operator.AccessToken)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "DPoP "+operator.AccessToken)
	req.Header.Set("DPoP", dpop)
	return p.send(req, out)
}

func (p *People) sendAsApp(ctx context.Context, token, method, path string, body any) error {
	req, err := buildJSONRequest(ctx, method, p.apiURL+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	return p.send(req, nil)
}

func buildJSONRequest(ctx context.Context, method, target string, body any) (*http.Request, error) {
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, target, reader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Idempotency-Key", ids.NewV7().String())
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	return req, nil
}

type problem struct {
	Code   string `json:"code"`
	Detail string `json:"detail"`
	Title  string `json:"title"`
}

// send answers Kagi's refusal of the person as invalid_person, so the operator sees why, and anything else as Kagi
// being unavailable.
func (p *People) send(req *http.Request, out any) error {
	resp, err := p.client.http.Do(req)
	if err != nil {
		return errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi did not answer"), err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return err
	}
	if resp.StatusCode >= 300 {
		var pr problem
		_ = json.Unmarshal(raw, &pr)
		detail := strings.TrimSpace(pr.Code + " " + cmp.Or(pr.Detail, pr.Title))
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			return errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi refused %s %s: %s", req.Method, req.URL.Path, detail))
		}
		if resp.StatusCode < 500 {
			return errs.New(domain.ErrInvalidPerson, detail)
		}
		return errs.New(domain.ErrProductUnavailable, fmt.Sprintf("Kagi answered %d to %s %s", resp.StatusCode, req.Method, req.URL.Path))
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, out)
}

func (p *People) issueAppToken(ctx context.Context, clientID, secret string) (string, error) {
	d, err := p.client.discover(ctx)
	if err != nil {
		return "", err
	}
	form := url.Values{"grant_type": {"client_credentials"}, "scope": {onboardingScopes}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.TokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.SetBasicAuth(url.QueryEscape(clientID), url.QueryEscape(secret))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	var body tokenResponse
	if err = p.client.sendJSON(req, &body); err != nil {
		return "", errors.Join(errs.New(domain.ErrProductUnavailable, "Kagi token endpoint"), err)
	}
	if body.AccessToken == "" {
		return "", errs.New(domain.ErrProductUnavailable, "Kagi issued no token to the onboarding app: "+body.Error)
	}
	return body.AccessToken, nil
}
