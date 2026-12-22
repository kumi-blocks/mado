package upstream

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"go.opentelemetry.io/otel/propagation"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

func TestTheProductReceivesTheTraceOfTheConsole(t *testing.T) {
	var seen http.Header
	product := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { seen = r.Header.Clone() }))
	t.Cleanup(product.Close)
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	proof, err := auth.NewProofSigner(key)
	if err != nil {
		t.Fatal(err)
	}
	client, err := NewClient(map[string]string{domain.ServiceKura: product.URL})
	if err != nil {
		t.Fatal(err)
	}

	const traceID = "0af7651916cd43dd8448eb211c80319c"
	incoming := propagation.MapCarrier{"traceparent": "00-" + traceID + "-b7ad6b7169203331-01", "baggage": "note=browser"}
	ctx := propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}).Extract(t.Context(), incoming)
	resp, err := client.Send(ctx, domain.ProductRequest{Service: domain.ServiceKura, Method: http.MethodGet, Path: "/kura/v1/ledgers"},
		domain.ProductToken{AccessToken: "token"}, proof)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if got := seen.Get("Traceparent"); !strings.Contains(got, traceID) {
		t.Errorf("traceparent = %q, want the trace %s", got, traceID)
	}
	if got := seen.Get("Baggage"); got != "" {
		t.Errorf("the product received the baggage of the browser: %q", got)
	}
}
