// Package proxy forwards /api/<service>/<contract path> to the product, only for the operations its contract
// declares for the kind of caller of the session, with the session's token and proof. The product stays the owner of the authorization (ADR 02).
package proxy

import (
	"bytes"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/console/httpapi"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

const (
	Prefix       = "/api/"
	maxBodyBytes = 1 << 20
)

// forwardedRequestHeaders are all the browser may send to a product; the console sets Authorization, DPoP and the trace.
var forwardedRequestHeaders = []string{"Content-Type", "Accept", "Accept-Language", "Idempotency-Key", "If-Match"}

// droppedResponseHeaders never reach the browser: auth challenges are the console's business, cookies are not the
// product's to set on the console origin, and hop-by-hop headers belong to one connection.
var droppedResponseHeaders = map[string]bool{
	"Set-Cookie": true, "Www-Authenticate": true, "Connection": true, "Keep-Alive": true, "Transfer-Encoding": true,
	"Content-Length": true, "Access-Control-Allow-Origin": true, "Access-Control-Allow-Credentials": true,
	"Access-Control-Allow-Headers": true, "Access-Control-Allow-Methods": true, "Access-Control-Expose-Headers": true,
	"Strict-Transport-Security": true, "Content-Security-Policy": true,
}

type Handler struct {
	catalog *domain.Catalog
	caller  domain.ProductCaller
	logger  *slog.Logger
}

func NewHandler(catalog *domain.Catalog, caller domain.ProductCaller, logger *slog.Logger) *Handler {
	return &Handler{catalog: catalog, caller: caller, logger: logger}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if err := h.forward(w, r); err != nil {
		if maxAge, ok := domain.ReadMaxAge(err); ok {
			w.Header().Set("WWW-Authenticate", buildChallenge(maxAge))
		}
		httpkit.WriteError(w, r, h.logger, err)
	}
}

func (h *Handler) forward(w http.ResponseWriter, r *http.Request) error {
	s, ok := httpapi.ReadSession(r.Context())
	if !ok {
		return errs.New(domain.ErrSessionRequired, "")
	}
	service, path, ok := splitPath(r.URL.Path)
	if !ok {
		return errs.New(domain.ErrOperationNotDeclared, "use /api/<service>/<path of its contract>")
	}
	op, ok := h.catalog.FindOperation(service, r.Method, path)
	if !ok || !domain.IsReachable(s.Area, service) || !op.Takes(s.Area) {
		return errs.New(domain.ErrOperationNotDeclared, r.Method+" "+path+" is not an operation of "+service)
	}
	body, err := readBody(r)
	if err != nil {
		return err
	}
	_, escaped, _ := splitPath(r.URL.EscapedPath())
	resp, err := h.caller.CallProduct(r.Context(), s, domain.ProductRequest{Service: service, Method: r.Method, Path: escaped,
		RawQuery: r.URL.RawQuery, Header: copyRequestHeaders(r.Header), Body: body, MovesMoney: op.MovesMoney, Operation: op.ReadName()})
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	for name, values := range resp.Header {
		if !droppedResponseHeaders[http.CanonicalHeaderKey(name)] {
			w.Header()[name] = values
		}
	}
	w.WriteHeader(resp.StatusCode)
	if _, err = io.Copy(w, resp.Body); err != nil {
		h.logger.WarnContext(r.Context(), "copy the product answer", "service", service, "operation", op.ID, "error", err)
	}
	return nil
}

// buildChallenge tells the SPA how recent the second factor must be, in the terms of RFC 9470. The scheme is the
// console's session, not the product's token, which the browser never has.
func buildChallenge(maxAge time.Duration) string {
	return fmt.Sprintf(`Session error="insufficient_user_authentication", max_age=%d`, int(maxAge.Seconds()))
}

// splitPath turns /api/kura/kura/v1/ledgers into kura and /kura/v1/ledgers.
func splitPath(p string) (string, string, bool) {
	rest, ok := strings.CutPrefix(p, Prefix)
	if !ok {
		return "", "", false
	}
	service, path, ok := strings.Cut(rest, "/")
	if !ok || service == "" {
		return "", "", false
	}
	return service, "/" + path, true
}

func readBody(r *http.Request) (io.Reader, error) {
	if r.Body == nil || r.Body == http.NoBody {
		return nil, nil
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxBodyBytes {
		return nil, errs.New(domain.ErrRequestTooLarge, "the body is limited to 1 MiB")
	}
	if len(raw) == 0 {
		return nil, nil
	}
	return bytes.NewReader(raw), nil
}

func copyRequestHeaders(in http.Header) http.Header {
	out := http.Header{}
	for _, name := range forwardedRequestHeaders {
		if values := in.Values(name); len(values) > 0 {
			out[http.CanonicalHeaderKey(name)] = values
		}
	}
	return out
}
