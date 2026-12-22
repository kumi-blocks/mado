package upstream

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"go.opentelemetry.io/otel/propagation"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

// startProduct answers a client of a product that keeps the headers of its last request, and the key of the proofs.
func startProduct(t *testing.T) (client *Client, proof *auth.ProofSigner, readSeen func() http.Header) {
	t.Helper()
	var seen http.Header
	product := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { seen = r.Header.Clone() }))
	t.Cleanup(product.Close)
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	if proof, err = auth.NewProofSigner(key); err != nil {
		t.Fatal(err)
	}
	if client, err = NewClient(map[string]string{domain.ServiceKura: product.URL}); err != nil {
		t.Fatal(err)
	}
	return client, proof, func() http.Header { return seen }
}

func TestTheProductReceivesTheTraceOfTheConsole(t *testing.T) {
	client, proof, readSeen := startProduct(t)
	const traceID = "0af7651916cd43dd8448eb211c80319c"
	incoming := propagation.MapCarrier{"traceparent": "00-" + traceID + "-b7ad6b7169203331-01", "baggage": "note=browser"}
	ctx := propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}).Extract(t.Context(), incoming)
	resp, err := client.Send(ctx, domain.ProductRequest{Service: domain.ServiceKura, Method: http.MethodGet, Path: "/kura/v1/ledgers"},
		domain.ProductToken{AccessToken: "token"}, proof)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	seen := readSeen()
	if got := seen.Get("Traceparent"); !strings.Contains(got, traceID) {
		t.Errorf("traceparent = %q, want the trace %s", got, traceID)
	}
	if got := seen.Get("Baggage"); got != "" {
		t.Errorf("the product received the baggage of the browser: %q", got)
	}
}

func TestTheProductReceivesTheAddressTheConsoleResolved(t *testing.T) {
	client, proof, readSeen := startProduct(t)
	for name, tc := range map[string]struct {
		client domain.SignInClient
		want   []string
	}{
		"resolved":     {domain.SignInClient{IP: "203.0.113.9"}, []string{"203.0.113.9"}},
		"not resolved": {domain.SignInClient{}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			resp, err := client.Send(domain.WithClient(t.Context(), tc.client), domain.ProductRequest{
				Service: domain.ServiceKura, Method: http.MethodGet, Path: "/kura/v1/ledgers",
				Header: http.Header{"X-Forwarded-For": {"198.51.100.7"}},
			}, domain.ProductToken{AccessToken: "token"}, proof)
			if err != nil {
				t.Fatal(err)
			}
			_ = resp.Body.Close()
			if got := readSeen().Values("X-Forwarded-For"); !slices.Equal(got, tc.want) {
				t.Errorf("X-Forwarded-For = %q, want %q", got, tc.want)
			}
		})
	}
}
