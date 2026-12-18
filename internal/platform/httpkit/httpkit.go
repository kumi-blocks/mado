// Package httpkit is what the HTTP surface of the console shares: the huma configuration of /bff, the problem
// answers and the headers every response carries.
package httpkit

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-openapi/go/apierr"
	"go.opentelemetry.io/otel/trace"
)

const (
	SecurityScheme       = "sessionCookie"
	SignInSecurityScheme = "signInCookie"
	SessionCookie        = "__Host-mado"
	SignInCookie         = "__Host-mado-login"
	SSOCookie            = "__Host-mado-sso"
	contentPolicy        = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; form-action 'self'"
)

// Register adds operations to api.
type Register func(api huma.API)

// NewConfig is the huma configuration of the console's own API: OpenAPI 3.1 and the session cookie.
func NewConfig() huma.Config {
	config := huma.DefaultConfig("Kumi Mado BFF", "1.0.0")
	config.Info.Description = "The console's own API: the sign-in on the console's screen, who is signed in, what the tenant and the person may use, and logout. " +
		"Product operations are forwarded under /api/<service> as their own contracts declare them."
	config.Info.License = &huma.License{Name: "Proprietary", Identifier: "LicenseRef-Proprietary"}
	config.Info.Contact = &huma.Contact{Name: "Kumi", URL: "https://kumi.dev"}
	config.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		SecurityScheme:       {Type: "apiKey", In: "cookie", Name: SessionCookie},
		SignInSecurityScheme: {Type: "apiKey", In: "cookie", Name: SignInCookie},
	}
	config.Tags = []*huma.Tag{{Name: "Session", Description: "The console session."},
		{Name: "Sign-in", Description: "The sign-in on the console's own screen, through Kagi's sign-in API (ADR 30)."}}
	config.DocsPath = ""
	config.OpenAPIPath = ""
	config.SchemasPath = ""
	config.CreateHooks = nil
	return config
}

func NewAPI(mux humago.Mux, catalog []errs.Definition, modules ...Register) huma.API {
	api := humago.New(mux, NewConfig())
	apierr.Install(api, catalog)
	for _, register := range modules {
		register(api)
	}
	return api
}

func ExportSpec(catalog []errs.Definition, modules ...Register) ([]byte, error) {
	return NewAPI(http.NewServeMux(), catalog, modules...).OpenAPI().YAML()
}

// NewOperation fills what every /bff operation has: the session cookie.
func NewOperation(op huma.Operation, defs ...errs.Definition) huma.Operation {
	op.Security = []map[string][]string{{SecurityScheme: {}}}
	return apierr.Declare(op, defs...)
}

// NewSignInOperation is a step of a sign-in in flight: the login cookie instead of the session one, unless the
// operation says it needs none.
func NewSignInOperation(op huma.Operation, defs ...errs.Definition) huma.Operation {
	if op.Security == nil {
		op.Security = []map[string][]string{{SignInSecurityScheme: {}}}
	}
	return apierr.Declare(op, defs...)
}

// WriteError answers err as application/problem+json with the trace id, logging what is not a known error.
func WriteError(w http.ResponseWriter, r *http.Request, logger *slog.Logger, err error) {
	kerr, ok := errs.As(err)
	if !ok {
		logger.ErrorContext(r.Context(), "console request failed", "path", r.URL.Path, "error", err)
		kerr = errs.New(errs.Internal, "")
	}
	_ = errs.WriteProblem(w, errs.ToProblem(kerr, r.URL.Path, ReadTraceID(r.Context())))
}

func ReadTraceID(ctx context.Context) string {
	if sc := trace.SpanContextFromContext(ctx); sc.HasTraceID() {
		return sc.TraceID().String()
	}
	return ""
}

// AddSecurityHeaders puts the CSP and the other browser defenses on every answer of the console (ADR 24).
func AddSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", contentPolicy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}
