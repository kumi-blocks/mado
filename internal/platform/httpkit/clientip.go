package httpkit

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// TrustedProxies are the gateways in front of the console (MADO_TRUSTED_PROXIES). X-Forwarded-For is read only past
// them; without any, the browser is the address of the connection (ADR 30, point 4).
type TrustedProxies struct {
	prefixes []netip.Prefix
}

// ParseTrustedProxies reads CIDRs or single addresses.
func ParseTrustedProxies(values []string) (TrustedProxies, error) {
	var out TrustedProxies
	for _, raw := range values {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		if !strings.Contains(raw, "/") {
			addr, err := netip.ParseAddr(raw)
			if err != nil {
				return TrustedProxies{}, fmt.Errorf("MADO_TRUSTED_PROXIES: %q is not an address or a CIDR", raw)
			}
			out.prefixes = append(out.prefixes, netip.PrefixFrom(addr.Unmap(), addr.Unmap().BitLen()))
			continue
		}
		prefix, err := netip.ParsePrefix(raw)
		if err != nil {
			return TrustedProxies{}, fmt.Errorf("MADO_TRUSTED_PROXIES: %q is not an address or a CIDR", raw)
		}
		out.prefixes = append(out.prefixes, prefix.Masked())
	}
	return out, nil
}

func (p TrustedProxies) isTrusted(addr netip.Addr) bool {
	for _, prefix := range p.prefixes {
		if prefix.Contains(addr.Unmap()) {
			return true
		}
	}
	return false
}

// ReadClientIP walks X-Forwarded-For from the right while the hop is a trusted proxy, and answers the first one
// that is not.
func (p TrustedProxies) ReadClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	client := peer.Unmap()
	if !p.isTrusted(client) {
		return client.String()
	}
	hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		hop, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil {
			break
		}
		client = hop.Unmap()
		if !p.isTrusted(client) {
			break
		}
	}
	return client.String()
}
