// Package httpapi is the console's own surface under /bff: login and its callback, who is signed in, logout and the
// keys Kagi reads to trust the console (ADR 24, sections 2, 6 and 8).
package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-jose/go-jose/v4"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"

	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/console/query"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

const (
	loginCookie      = "__Host-mado-login"
	lastTenantCookie = "mado_last_tenant"
	lastTenantMaxAge = 90 * 24 * time.Hour
)

type Handlers struct {
	StartLogin   *command.StartLogin
	FinishLogin  *command.FinishLogin
	Logout       *command.Logout
	ReadMe       *query.ReadMe
	People       *command.CreateClientPerson
	Guard        *Guard
	ClientKeys   func(ctx context.Context) (jose.JSONWebKeySet, error)
	PublicOrigin string
	Logger       *slog.Logger
}

// ListCatalog is every error /bff answers.
func ListCatalog() []errs.Definition {
	return []errs.Definition{errs.Internal, domain.ErrSessionRequired, domain.ErrCSRFRejected, domain.ErrLoginFailed,
		domain.ErrInvalidReturnTo, domain.ErrStepUpRequired, domain.ErrOperationNotDeclared, domain.ErrProductUnavailable,
		domain.ErrRequestTooLarge, domain.ErrPlatformOnly, domain.ErrInvalidPerson}
}

type UserBody struct {
	Subject string `json:"subject" doc:"Subject of the person in Kagi"`
	Name    string `json:"name" doc:"Display name"`
}

type ProductBody struct {
	Name         string `json:"name" doc:"Product, such as kura"`
	Installed    bool   `json:"installed" doc:"The product runs in this installation"`
	Contracted   bool   `json:"contracted" doc:"The tenant contracted the product"`
	UsageBlocked bool   `json:"usage_blocked" doc:"Metered actions are blocked for the tenant"`
}

type MeBody struct {
	TenantID            string        `json:"tenant_id" doc:"Tenant of the session"`
	TenantName          string        `json:"tenant_name,omitempty" doc:"Name of the tenant in its contract; empty in the platform area or without a contract"`
	Area                string        `json:"area" enum:"tenant,platform" doc:"Which area of the console the session opens"`
	User                UserBody      `json:"user"`
	MFA                 bool          `json:"mfa" doc:"The login proved a second factor; money needs it"`
	CSRFToken           string        `json:"csrf_token" doc:"Send it in X-Mado-CSRF with every write"`
	ExpiresAt           time.Time     `json:"expires_at" doc:"When the session ends, at most 8 h after the login"`
	Products            []ProductBody `json:"products" doc:"Products of the tenant: installed, contracted or both"`
	Operations          []string      `json:"operations" doc:"Product operations the person may call, as <service>.<operationId>"`
	ContractUnavailable bool          `json:"contract_unavailable" doc:"The contract could not be read; only the organization is shown"`
}

type MeOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         MeBody
}

type LogoutOutput struct {
	SetCookie []http.Cookie `header:"Set-Cookie"`
	Body      struct {
		LogoutURL string `json:"logout_url" doc:"Kagi's logout, which ends the session of the login pages and comes back to the console"`
	}
}

// Register adds the huma operations of /bff.
func (h Handlers) Register(api huma.API) {
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "getMe", Method: http.MethodGet, Path: "/bff/me", Tags: []string{"Session"},
		Summary: "Who is signed in", Description: "Answers the session, the CSRF token and what the menu shows: contracted ∩ installed ∩ granted.",
	}, domain.ErrSessionRequired), h.readMe)
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "logout", Method: http.MethodPost, Path: "/bff/logout", Tags: []string{"Session"},
		Summary: "Sign out", Description: "Revokes the refresh token, ends the session and answers where to send the browser.",
	}, domain.ErrSessionRequired, domain.ErrCSRFRejected), h.logout)
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "createClientPerson", Method: http.MethodPost, Path: "/bff/platform/tenants/{tenant_id}/people",
		Tags: []string{"Platform"}, DefaultStatus: http.StatusCreated, Summary: "Create a person of a customer tenant",
		Description: "Platform operators only, with the second factor. Creates a tenant-admin or an auditor in Kagi with a generated password, answered once (ADR 24, section 13.6).",
	}, domain.ErrSessionRequired, domain.ErrCSRFRejected, domain.ErrStepUpRequired, domain.ErrPlatformOnly,
		domain.ErrInvalidPerson, domain.ErrProductUnavailable), h.createPerson)
}

type CreatePersonInput struct {
	TenantID string `path:"tenant_id" format:"uuid" doc:"Customer tenant"`
	Body     struct {
		Username    string `json:"username" minLength:"1" maxLength:"100" doc:"Username in Kagi"`
		DisplayName string `json:"display_name" maxLength:"100" doc:"Name shown in the console"`
		Email       string `json:"email" format:"email" doc:"Email the person signs in with"`
		Profile     string `json:"profile" enum:"tenant-admin,auditor" doc:"Profile of the person in the tenant"`
	}
}

type CreatePersonOutput struct {
	Body struct {
		Username string `json:"username" doc:"Username in Kagi"`
		Password string `json:"password" doc:"Initial password, generated by the console and shown only once"`
		LoginURL string `json:"login_url" doc:"Page of the tenant in the console, to send to the person"`
	}
}

func (h Handlers) createPerson(ctx context.Context, in *CreatePersonInput) (*CreatePersonOutput, error) {
	s, ok := ReadSession(ctx)
	if !ok {
		return nil, errs.New(domain.ErrSessionRequired, "")
	}
	tenantID, err := ids.Parse(in.TenantID)
	if err != nil {
		return nil, errs.New(domain.ErrInvalidPerson, "tenant_id must be a tenant id")
	}
	person, err := h.People.Execute(ctx, s, command.CreateClientPersonInput{TenantID: tenantID, Username: in.Body.Username,
		DisplayName: in.Body.DisplayName, Email: in.Body.Email, Profile: in.Body.Profile})
	if err != nil {
		return nil, err
	}
	out := &CreatePersonOutput{}
	out.Body.Username, out.Body.Password = person.Username, person.Password
	out.Body.LoginURL = h.PublicOrigin + "/t/" + tenantID.String()
	return out, nil
}

func (h Handlers) readMe(ctx context.Context, _ *struct{}) (*MeOutput, error) {
	s, ok := ReadSession(ctx)
	if !ok {
		return nil, errs.New(domain.ErrSessionRequired, "")
	}
	me, err := h.ReadMe.Execute(ctx, s)
	if err != nil {
		return nil, err
	}
	products := make([]ProductBody, 0, len(me.Capabilities.Products))
	for _, p := range me.Capabilities.Products {
		products = append(products, ProductBody{Name: p.Name, Installed: p.Installed, Contracted: p.Contracted, UsageBlocked: p.UsageBlocked})
	}
	return &MeOutput{CacheControl: "no-store", Body: MeBody{TenantID: s.TenantID.String(), TenantName: me.TenantName, Area: string(s.Area),
		User: UserBody{Subject: s.Subject, Name: s.DisplayName}, MFA: s.HasMFA(), CSRFToken: s.CSRFToken, ExpiresAt: s.ExpiresAt,
		Products: products, Operations: me.Capabilities.Operations, ContractUnavailable: me.ContractUnavailable}}, nil
}

func (h Handlers) logout(ctx context.Context, _ *struct{}) (*LogoutOutput, error) {
	s, ok := ReadSession(ctx)
	if !ok {
		return nil, errs.New(domain.ErrSessionRequired, "")
	}
	target, err := h.Logout.Execute(ctx, s)
	if err != nil {
		return nil, err
	}
	out := &LogoutOutput{SetCookie: []http.Cookie{buildCookie(httpkit.SessionCookie, "", -1, true)}}
	out.Body.LogoutURL = target
	return out, nil
}

// MountBrowserRoutes adds the routes the browser navigates to, which answer redirects and not JSON.
func (h Handlers) MountBrowserRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /bff/login", h.startLogin)
	mux.HandleFunc("GET /bff/callback", h.finishLogin)
	mux.HandleFunc("GET /bff/jwks", h.listClientKeys)
}

func (h Handlers) startLogin(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	in := command.StartLoginInput{ReturnTo: q.Get("return_to")}
	if q.Get("step_up") == "1" {
		s, ok := h.Guard.ReadOptionalSession(r)
		if !ok {
			httpkit.WriteError(w, r, h.Logger, errs.New(domain.ErrSessionRequired, "sign in before confirming"))
			return
		}
		in.TenantID, in.StepUpOf = s.TenantID, s.IDHash
	} else {
		tenantID, err := ids.Parse(q.Get("tenant"))
		if err != nil || tenantID.IsNil() {
			httpkit.WriteError(w, r, h.Logger, errs.New(domain.ErrLoginFailed, "tenant must be the tenant id"))
			return
		}
		in.TenantID = tenantID
		if in.ReturnTo == "" {
			in.ReturnTo = "/t/" + tenantID.String()
		}
	}
	out, err := h.StartLogin.Execute(r.Context(), in)
	if err != nil {
		httpkit.WriteError(w, r, h.Logger, err)
		return
	}
	http.SetCookie(w, ptr(buildCookie(loginCookie, out.State, int(domain.LoginLifetime.Seconds()), true)))
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, out.AuthorizeURL, http.StatusFound)
}

func (h Handlers) finishLogin(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	http.SetCookie(w, ptr(buildCookie(loginCookie, "", -1, true)))
	w.Header().Set("Cache-Control", "no-store")
	if code := q.Get("error"); code != "" {
		h.redirectToLoginError(w, r, code)
		return
	}
	var cookieState string
	if c, err := r.Cookie(loginCookie); err == nil {
		cookieState = c.Value
	}
	out, err := h.FinishLogin.Execute(r.Context(), command.FinishLoginInput{State: q.Get("state"), CookieState: cookieState, Code: q.Get("code")})
	if err != nil {
		h.Logger.WarnContext(r.Context(), "console sign-in failed", "error", err)
		h.redirectToLoginError(w, r, "login_failed")
		return
	}
	maxAge := int(out.Session.ExpiresAt.Sub(out.Session.CreatedAt).Seconds())
	http.SetCookie(w, ptr(buildCookie(httpkit.SessionCookie, out.Session.ID, maxAge, true)))
	last := buildCookie(lastTenantCookie, out.Session.TenantID.String(), int(lastTenantMaxAge.Seconds()), false)
	http.SetCookie(w, &last)
	http.Redirect(w, r, out.ReturnTo, http.StatusFound)
}

func (h Handlers) redirectToLoginError(w http.ResponseWriter, r *http.Request, code string) {
	http.Redirect(w, r, "/?"+url.Values{"login_error": {code}}.Encode(), http.StatusFound)
}

func (h Handlers) listClientKeys(w http.ResponseWriter, r *http.Request) {
	set, err := h.ClientKeys(r.Context())
	if err != nil {
		httpkit.WriteError(w, r, h.Logger, err)
		return
	}
	w.Header().Set("Content-Type", "application/jwk-set+json")
	w.Header().Set("Cache-Control", "max-age=300")
	if err = json.NewEncoder(w).Encode(set); err != nil {
		h.Logger.WarnContext(r.Context(), "write the console keys", "error", err)
	}
}

// buildCookie is a __Host- cookie when httpOnly: Secure, Path=/, no Domain. SameSite=Lax because Kagi sends the
// browser back from another host.
func buildCookie(name, value string, maxAge int, httpOnly bool) http.Cookie {
	return http.Cookie{Name: name, Value: value, Path: "/", MaxAge: maxAge, Secure: true, HttpOnly: httpOnly, SameSite: http.SameSiteLaxMode}
}

func ptr(c http.Cookie) *http.Cookie { return &c }
