package kagi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/keystest"
)

const publicIssuer = "https://auth.kumi.test"

func TestClientReachesKagiThroughTheUpstreamWithThePublicHost(t *testing.T) {
	var mu sync.Mutex
	var hosts []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hosts = append(hosts, r.Host)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"issuer":%q,"token_endpoint":%q,"jwks_uri":%q}`, publicIssuer, publicIssuer+"/token", publicIssuer+"/jwks")
	}))
	t.Cleanup(server.Close)
	k, _ := keystest.NewKeys(t, "mado-sessions")
	client := NewClient(Config{Issuer: publicIssuer, ClientRing: "mado-client"}, "https://console.test", server.URL, k.Signer(), clock.System())

	d, err := client.discover(context.Background())
	if err != nil {
		t.Fatalf("discovery through the upstream: %v", err)
	}
	if d.TokenEndpoint != publicIssuer+"/token" {
		t.Errorf("token endpoint = %q, want the advertised public one for iss, aud and the DPoP htu", d.TokenEndpoint)
	}
	if len(hosts) != 1 || hosts[0] != "auth.kumi.test" {
		t.Errorf("Kagi saw Host %v, want the issuer's", hosts)
	}
}

func TestUpstreamTransportLeavesOtherOriginsAlone(t *testing.T) {
	var host string
	other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { host = r.Host }))
	t.Cleanup(other.Close)
	transport := newUpstreamTransport(publicIssuer, "http://kagi.internal:8000")
	req, _ := http.NewRequest(http.MethodGet, other.URL+"/x", nil)
	resp, err := transport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if host != req.URL.Host {
		t.Errorf("Host = %q, want %q", host, req.URL.Host)
	}
}

func TestUpstreamTransportIsPlainWithoutAnotherOrigin(t *testing.T) {
	for _, upstream := range []string{"", publicIssuer, publicIssuer + "/", "::bad"} {
		if _, routed := newUpstreamTransport(publicIssuer, upstream).(*upstreamTransport); routed {
			t.Errorf("upstream %q: the requests are sent to another origin", upstream)
		}
	}
}
