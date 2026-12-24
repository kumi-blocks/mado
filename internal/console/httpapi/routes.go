// Package httpapi is the console's own surface under /bff: the sign-in on the console's screen, who is signed in,
// logout and the keys Kagi reads to trust the console (ADR 24, sections 2, 6 and 8; ADR 30).
package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-jose/go-jose/v4"
	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/console/query"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

type Handlers struct {
	SignIn     SignInHandlers
	Logout     *command.Logout
	ReadMe     *query.ReadMe
	Catalog    *query.ReadCatalog
	ClientKeys func(ctx context.Context) (jose.JSONWebKeySet, error)
	Logger     *slog.Logger
}

// ListCatalog is every error /bff answers.
func ListCatalog() []errs.Definition {
	return []errs.Definition{errs.Internal, domain.ErrSessionRequired, domain.ErrCSRFRejected, domain.ErrLoginFailed,
		domain.ErrInvalidReturnTo, domain.ErrStepUpRequired, domain.ErrOperationNotDeclared, domain.ErrProductUnavailable,
		domain.ErrRequestTooLarge, domain.ErrSignInExpired,
		domain.ErrPasswordExpired, domain.ErrSignInLocked, domain.ErrMFAFailed, domain.ErrTenantUnavailable,
		domain.ErrPasswordRejected, domain.ErrAddressNotAllowed, domain.ErrResetLinkExpired, domain.ErrSSOUnavailable,
		domain.ErrInvitationExpired, domain.ErrInvitationTaken, domain.ErrRecoveryExpired, domain.ErrRecoveryWaiting,
		domain.ErrMFACodeUsed}
}

type UserBody struct {
	Subject string `json:"subject" doc:"Subject of the person in Kagi"`
	Name    string `json:"name" doc:"Display name"`
	Email   string `json:"email" doc:"Email the person signed in with, to fill the sign-in again when a second factor is asked"`
}

type ProductBody struct {
	Name         string `json:"name" doc:"Product, such as kura"`
	Installed    bool   `json:"installed" doc:"The product runs in this installation"`
	Contracted   bool   `json:"contracted" doc:"The tenant contracted the product"`
	UsageBlocked bool   `json:"usage_blocked" doc:"Metered actions are blocked for the tenant"`
}

type ExtensionBody struct {
	Name      string `json:"name" doc:"Extension, such as nagare"`
	Installed bool   `json:"installed" doc:"The extension runs in this installation"`
	Enabled   bool   `json:"enabled" doc:"It is on for the tenant now"`
	AlwaysOn  bool   `json:"always_on" doc:"It has no switch: installed is on"`
}

type BrandBody struct {
	DisplayName string `json:"display_name,omitempty" doc:"Name the customer shows inside the console"`
	LogoURL     string `json:"logo_url,omitempty" doc:"Path of the logo for a light background, through the console's proxy and with its version"`
	LogoDarkURL string `json:"logo_dark_url,omitempty" doc:"Path of the logo for a dark background, through the console's proxy and with its version"`
}

type MeBody struct {
	TenantID            string          `json:"tenant_id" doc:"Tenant of the session"`
	TenantName          string          `json:"tenant_name,omitempty" doc:"Name of the tenant in its contract; empty in the platform area or without a contract"`
	TenantKind          string          `json:"tenant_kind,omitempty" enum:"saas,byoc,platform" doc:"Customer of Kumi's SaaS, customer that runs its own installation, or Kumi itself; empty when the contract could not be read"`
	OwnInstallation     bool            `json:"own_installation" doc:"This console runs in the customer's own installation, with its contract in the registry file"`
	Area                string          `json:"area" enum:"tenant,platform" doc:"Which area of the console the session opens"`
	User                UserBody        `json:"user"`
	MFA                 bool            `json:"mfa" doc:"The login proved a second factor"`
	MFARequired         bool            `json:"mfa_required" doc:"The tenant asks for the second factor; off, only the fresh_mfa actions ask for it (ADR 32, ADR 40)"`
	CSRFToken           string          `json:"csrf_token" doc:"Send it in X-Mado-CSRF with every write"`
	ExpiresAt           time.Time       `json:"expires_at" doc:"When the session ends, at most 8 h after the login"`
	Products            []ProductBody   `json:"products" doc:"Products of the tenant: installed, contracted or both"`
	Extensions          []ExtensionBody `json:"extensions" doc:"Extensions of the tenant, on or off (ADR 41)"`
	Operations          []string        `json:"operations" doc:"Product operations the person may call, as <service>.<operationId>"`
	Scopes              []string        `json:"scopes" doc:"Scopes the person holds in the products the session reaches; a profile is built only from these"`
	ContractUnavailable bool            `json:"contract_unavailable" doc:"The contract could not be read; only the organization is shown"`
	TimeZone            string          `json:"time_zone" doc:"IANA time zone the screens show dates in; America/Sao_Paulo until the tenant picks one"`
	Brand               BrandBody       `json:"brand" doc:"The customer's brand inside the console; the sign-in screen stays Kumi's"`
	ClientIP            string          `json:"client_ip" doc:"The address the console sees the browser at, so the IP allowlist never locks its editor out"`
}

type MeOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         MeBody
}

type CatalogOperationBody struct {
	Name     string `json:"name" doc:"Operation as <service>.<operationId>"`
	Scope    string `json:"scope" doc:"Scope it asks for; empty for one any token of the tenant may call"`
	StepUp   bool   `json:"step_up" doc:"It asks for a session with the second factor, when the tenant asks for one"`
	FreshMFA bool   `json:"fresh_mfa" doc:"It asks for a recent second factor, whatever the tenant's policy: the product answers MADO-0001 when the last one is too old"`
}

type ScopeLabelBody struct {
	EN string `json:"en"`
	PT string `json:"pt"`
}

type CatalogScopeBody struct {
	Name        string         `json:"name" doc:"Scope as <service>:<resource>:<action>"`
	Service     string         `json:"service" doc:"Service whose contract declares it"`
	Description string         `json:"description" doc:"What it lets the caller do"`
	Label       ScopeLabelBody `json:"label" doc:"Page or subject it belongs to"`
	Callers     []string       `json:"callers" doc:"Who may hold it: person, app, operator or service:<name>; an operator also counts as a person in Kumi's own tenant"`
	Tenant      string         `json:"tenant" enum:"own,customers,installation" doc:"Whose data it acts on: the caller's tenant, the record of customer tenants, or the installation"`
	Grants      string         `json:"grants,omitempty" enum:"credential,invitation" doc:"What it gives to somebody else, when it gives access"`
	Money       bool           `json:"money" doc:"It moves money"`
	StepUp      bool           `json:"step_up" doc:"It asks for a session with the second factor, when the tenant asks for one"`
	FreshMFA    bool           `json:"fresh_mfa" doc:"It asks for a recent second factor, whatever the tenant's policy"`
}

type CatalogOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         struct {
		Operations []CatalogOperationBody `json:"operations" doc:"Operations the kind of session may call"`
		Scopes     []CatalogScopeBody     `json:"scopes" doc:"Who may call what, from the contracts of the installed services. The scopes of the installation come only to its operators"`
	}
}

type LogoutOutput struct {
	SetCookie []http.Cookie `header:"Set-Cookie"`
}

// Register adds the huma operations of /bff.
func (h Handlers) Register(api huma.API) {
	h.SignIn.Register(api)
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "getMe", Method: http.MethodGet, Path: "/bff/me", Tags: []string{"Session"},
		Summary: "Who is signed in", Description: "Answers the session, the CSRF token and what the menu shows: contracted ∩ installed ∩ granted.",
	}, domain.ErrSessionRequired, domain.ErrAddressNotAllowed), h.readMe)
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "getConsoleCatalog", Method: http.MethodGet, Path: "/bff/catalog", Tags: []string{"Session"},
		Summary:     "Operations and scopes of the products",
		Description: "Each operation the console forwards to a session like this one, for the profile editor's preview of pages, and each scope with who may call it and on which tenant (ADR 42).",
	}, domain.ErrSessionRequired, domain.ErrAddressNotAllowed), h.readCatalog)
	huma.Register(api, httpkit.NewOperation(huma.Operation{
		OperationID: "logout", Method: http.MethodPost, Path: "/bff/logout", Tags: []string{"Session"}, DefaultStatus: http.StatusNoContent,
		Summary: "Sign out", Description: "Revokes the refresh token and ends the session; Kagi keeps no session in the browser.",
	}, domain.ErrSessionRequired, domain.ErrCSRFRejected), h.logout)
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
	extensions := make([]ExtensionBody, 0, len(me.Capabilities.Extensions))
	for _, e := range me.Capabilities.Extensions {
		extensions = append(extensions, ExtensionBody{Name: e.Name, Installed: e.Installed, Enabled: e.Enabled, AlwaysOn: e.AlwaysOn})
	}
	return &MeOutput{CacheControl: "no-store", Body: MeBody{TenantID: s.TenantID.String(), TenantName: me.TenantName, Area: string(s.Area),
		TenantKind: string(me.TenantKind), OwnInstallation: me.OwnInstallation, Extensions: extensions,
		User: UserBody{Subject: s.Subject, Name: s.DisplayName, Email: s.Email}, MFA: s.HasMFA(), MFARequired: me.MFARequired, Scopes: nonNil(me.Scopes), CSRFToken: s.CSRFToken, ExpiresAt: s.ExpiresAt,
		Products: products, Operations: me.Capabilities.Operations, ContractUnavailable: me.ContractUnavailable, TimeZone: me.TimeZone,
		Brand:    BrandBody{DisplayName: me.Brand.DisplayName, LogoURL: me.Brand.LogoURL, LogoDarkURL: me.Brand.LogoDarkURL},
		ClientIP: domain.ReadClient(ctx).IP}}, nil
}

func (h Handlers) readCatalog(ctx context.Context, _ *struct{}) (*CatalogOutput, error) {
	s, ok := ReadSession(ctx)
	if !ok {
		return nil, errs.New(domain.ErrSessionRequired, "")
	}
	catalog := h.Catalog.Execute(s)
	out := &CatalogOutput{CacheControl: "private, max-age=300"}
	out.Body.Operations = make([]CatalogOperationBody, 0, len(catalog.Operations))
	for _, op := range catalog.Operations {
		out.Body.Operations = append(out.Body.Operations, CatalogOperationBody{Name: op.ReadName(), Scope: op.Permission, StepUp: op.NeedsMFA,
			FreshMFA: op.NeedsFreshMFA})
	}
	out.Body.Scopes = make([]CatalogScopeBody, 0, len(catalog.Scopes))
	for _, scope := range catalog.Scopes {
		out.Body.Scopes = append(out.Body.Scopes, buildScopeBody(scope))
	}
	return out, nil
}

func buildScopeBody(scope domain.Scope) CatalogScopeBody {
	callers := make([]string, 0, len(scope.Callers))
	for _, caller := range scope.Callers {
		callers = append(callers, string(caller))
	}
	return CatalogScopeBody{Name: string(scope.Name), Service: scope.Service, Description: scope.Description,
		Label: ScopeLabelBody{EN: scope.LabelEN, PT: scope.LabelPT}, Callers: callers, Tenant: string(scope.Tenant), Grants: string(scope.Grants),
		Money:  slices.Contains(scope.Marks, domain.MarkMoney) || auth.IsMoneyPermission(scope.Name),
		StepUp: slices.Contains(scope.Marks, domain.MarkStepUp), FreshMFA: slices.Contains(scope.Marks, domain.MarkFreshMFA)}
}

func nonNil(values []string) []string {
	if values == nil {
		return []string{}
	}
	return values
}

func (h Handlers) logout(ctx context.Context, _ *struct{}) (*LogoutOutput, error) {
	s, ok := ReadSession(ctx)
	if !ok {
		return nil, errs.New(domain.ErrSessionRequired, "")
	}
	if err := h.Logout.Execute(ctx, s); err != nil {
		return nil, err
	}
	return &LogoutOutput{SetCookie: []http.Cookie{buildCookie(httpkit.SessionCookie, "", -1)}}, nil
}

// MountBrowserRoutes adds the routes that answer something else than JSON. The provider's return has the sign-in
// guard's limit per address, and no CSRF header, since another site sends the browser there.
func (h Handlers) MountBrowserRoutes(mux *http.ServeMux, signIn *SignInGuard) {
	mux.HandleFunc("GET /bff/jwks", h.listClientKeys)
	mux.Handle("GET "+SSOCallbackPath, signIn.Wrap(http.HandlerFunc(h.finishSSO)))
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

// buildCookie is a __Host- cookie: Secure, Path=/, no Domain, HttpOnly and SameSite=Strict, since no other site
// sends the browser back to the console in the middle of a sign-in (ADR 30, point 4), except the identity provider,
// whose return has a cookie of its own (buildSSOCookie).
func buildCookie(name, value string, maxAge int) http.Cookie {
	return http.Cookie{Name: name, Value: value, Path: "/", MaxAge: maxAge, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode}
}
