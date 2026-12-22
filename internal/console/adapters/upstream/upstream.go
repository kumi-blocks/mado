// Package upstream sends the console's requests to the public origin of each product, so the htu of the DPoP proof
// is the one the product checks against AUTH_DPOP_ORIGINS (ADR 16, D3).
package upstream

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-runtime/go/app"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const requestTimeout = 30 * time.Second

type Client struct {
	origins map[string]string
	http    *http.Client
}

var _ domain.Upstream = (*Client)(nil)

// NewClient takes the origin of each installed product, such as https://api.kumi.example.
func NewClient(origins map[string]string) (*Client, error) {
	clean := map[string]string{}
	for service, origin := range origins {
		u, err := url.Parse(origin)
		if err != nil || !u.IsAbs() || u.Host == "" || (u.Path != "" && u.Path != "/") {
			return nil, fmt.Errorf("the origin of %s must be scheme://host[:port]: %q", service, origin)
		}
		clean[service] = strings.TrimSuffix(origin, "/")
	}
	return &Client{origins: clean, http: &http.Client{Timeout: requestTimeout, CheckRedirect: refuseRedirect,
		Transport: app.NewTracedTransport(http.DefaultTransport)}}, nil
}

func refuseRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// ListInstalled is every product with an origin.
func (c *Client) ListInstalled() []string {
	installed := make([]string, 0, len(c.origins))
	for service := range c.origins {
		installed = append(installed, service)
	}
	return installed
}

func (c *Client) Send(ctx context.Context, r domain.ProductRequest, token domain.ProductToken, proof *auth.ProofSigner) (*http.Response, error) {
	origin, ok := c.origins[r.Service]
	if !ok {
		return nil, errs.New(domain.ErrOperationNotDeclared, r.Service+" is not installed")
	}
	target := origin + r.Path
	req, err := http.NewRequestWithContext(ctx, r.Method, target, r.Body)
	if err != nil {
		return nil, err
	}
	req.URL.RawQuery = r.RawQuery
	for name, values := range r.Header {
		req.Header[name] = values
	}
	setClientAddress(req)
	dpop, err := proof.SignProof(r.Method, target, token.AccessToken)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "DPoP "+token.AccessToken)
	req.Header.Set("DPoP", dpop)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, errors.Join(errs.New(domain.ErrProductUnavailable, r.Service+" did not answer"), err)
	}
	return resp, nil
}

// setClientAddress names the browser as the console resolved it, for the trail of the product; whatever the browser
// wrote in X-Forwarded-For stays out.
func setClientAddress(req *http.Request) {
	req.Header.Del("X-Forwarded-For")
	if ip := domain.ReadClient(req.Context()).IP; ip != "" {
		req.Header.Set("X-Forwarded-For", ip)
	}
}
