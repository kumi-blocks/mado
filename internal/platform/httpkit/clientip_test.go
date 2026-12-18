package httpkit

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTheClientIPIsReadOnlyPastTrustedProxies(t *testing.T) {
	proxies, err := ParseTrustedProxies([]string{"10.0.0.0/8", "192.0.2.7"})
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name, remote, forwarded, want string
	}{
		{"a direct browser", "198.51.100.4:4000", "", "198.51.100.4"},
		{"a browser that forges the header", "198.51.100.4:4000", "203.0.113.9", "198.51.100.4"},
		{"behind the gateway", "10.1.2.3:4000", "203.0.113.9", "203.0.113.9"},
		{"behind two proxies", "10.1.2.3:4000", "203.0.113.9, 192.0.2.7", "203.0.113.9"},
		{"a forged hop before the real one", "10.1.2.3:4000", "1.1.1.1, 203.0.113.9", "203.0.113.9"},
		{"only proxies", "10.1.2.3:4000", "10.9.9.9", "10.9.9.9"},
		{"garbage in the header", "10.1.2.3:4000", "not-an-ip", "10.1.2.3"},
	}
	for _, c := range cases {
		r := httptest.NewRequest(http.MethodPost, "/bff/sign-in/password", nil)
		r.RemoteAddr = c.remote
		if c.forwarded != "" {
			r.Header.Set("X-Forwarded-For", c.forwarded)
		}
		if got := proxies.ReadClientIP(r); got != c.want {
			t.Errorf("%s: ip = %s, want %s", c.name, got, c.want)
		}
	}
	none, _ := ParseTrustedProxies(nil)
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r.RemoteAddr = "10.1.2.3:1"
	r.Header.Set("X-Forwarded-For", "203.0.113.9")
	if got := none.ReadClientIP(r); got != "10.1.2.3" {
		t.Errorf("without trusted proxies the header was read: %s", got)
	}
	if _, err = ParseTrustedProxies([]string{"10.0.0/8"}); err == nil {
		t.Error("a bad CIDR was accepted")
	}
}
