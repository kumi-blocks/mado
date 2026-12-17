// Package domain is the console's model: the server-side session of a person, the token it holds per product, the
// login in flight and what the tenant may see (ADR 24).
package domain

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"slices"
	"strings"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

type Area string

const (
	AreaTenant   Area = "tenant"
	AreaPlatform Area = "platform"
)

const (
	AbsoluteLifetime = 8 * time.Hour
	IdleTimeout      = 30 * time.Minute
	TouchEvery       = time.Minute
	LoginLifetime    = 5 * time.Minute
	tokenMargin      = 30 * time.Second
	secretBytes      = 32
	methodMFA        = "mfa"
)

// Session is one person signed in to the console. Only the hash of its id is stored; the id itself lives in the
// cookie and, right after the login, in ID.
type Session struct {
	ID                 string
	IDHash             []byte
	TenantID           ids.UUID
	Area               Area
	Subject            string
	DisplayName        string
	AMR                []string
	CSRFToken          string
	ProofKey           []byte
	ProofKeyThumbprint string
	RefreshToken       string
	IDToken            string
	CreatedAt          time.Time
	LastSeenAt         time.Time
	ExpiresAt          time.Time
}

// HasMFA says whether the login of the session proved a second factor (ADR 16, D4).
func (s Session) HasMFA() bool { return slices.Contains(s.AMR, methodMFA) }

// IsLive says whether the session is within its 8 h and was used in the last 30 min.
func (s Session) IsLive(now time.Time) bool {
	return now.Before(s.ExpiresAt) && now.Sub(s.LastSeenAt) < IdleTimeout
}

// NeedsTouch keeps the idle clock to one write a minute.
func (s Session) NeedsTouch(now time.Time) bool { return now.Sub(s.LastSeenAt) >= TouchEvery }

// ProductToken is the access token of one product, asked with resource=urn:kumi:<product>.
type ProductToken struct {
	Resource    string
	AccessToken string
	Scopes      []string
	ExpiresAt   time.Time
}

// IsFresh leaves a margin so a token never expires on its way to the product.
func (t ProductToken) IsFresh(now time.Time) bool { return now.Add(tokenMargin).Before(t.ExpiresAt) }

func (t ProductToken) HasScope(scope string) bool { return slices.Contains(t.Scopes, scope) }

// BuildResource is the RFC 8707 resource of a product (ADR 16, D2).
func BuildResource(service string) string { return "urn:kumi:" + service }

// PendingLogin is a login sent to Kagi and not back yet.
type PendingLogin struct {
	StateHash    []byte
	CodeVerifier string
	Nonce        string
	TenantID     ids.UUID
	ReturnTo     string
	StepUpOf     []byte
	CreatedAt    time.Time
}

func (p PendingLogin) IsExpired(now time.Time) bool { return now.Sub(p.CreatedAt) >= LoginLifetime }

// NewSecret is 256 random bits in base64url and its SHA-256, for session ids, states and nonces.
func NewSecret() (string, []byte, error) {
	raw := make([]byte, secretBytes)
	if _, err := rand.Read(raw); err != nil {
		return "", nil, err
	}
	secret := base64.RawURLEncoding.EncodeToString(raw)
	return secret, HashSecret(secret), nil
}

func HashSecret(secret string) []byte {
	sum := sha256.Sum256([]byte(secret))
	return sum[:]
}

// BuildCodeChallenge is the PKCE S256 challenge of a verifier (RFC 7636).
func BuildCodeChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// ParseReturnTo keeps a return address to a path of the console, so the login is never an open redirect.
func ParseReturnTo(raw string) (string, error) {
	if raw == "" {
		return "/", nil
	}
	if !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") || strings.ContainsAny(raw, "\\\r\n") || len(raw) > 2048 {
		return "", errs.New(ErrInvalidReturnTo, "return_to must be a path of the console")
	}
	return raw, nil
}
