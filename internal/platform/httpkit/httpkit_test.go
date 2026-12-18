package httpkit

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestImagesComeOnlyFromTheConsole: the logo goes through the console's proxy, so no other host serves an image
// inside the console (ADR 33, 4.4).
func TestImagesComeOnlyFromTheConsole(t *testing.T) {
	rec := httptest.NewRecorder()
	AddSecurityHeaders(http.NotFoundHandler()).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	policy := rec.Header().Get("Content-Security-Policy")
	if !strings.Contains(policy, "img-src 'self' data:;") || strings.Contains(policy, "https:") {
		t.Fatalf("policy = %s", policy)
	}
}
