package command

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

const insufficientAuthentication = "insufficient_user_authentication"

var maxAgePattern = regexp.MustCompile(`\bmax_age="?(\d{1,9})"?`)

type CallProductDeps struct {
	UnitOfWork domain.UnitOfWork
	Sessions   domain.SessionStore
	Identity   domain.IdentityProvider
	Upstream   domain.Upstream
	Clock      clock.Clock
	Logger     *slog.Logger
}

// CallProduct sends a request to a product with the session's token for that product, asking Kagi for one when the
// stored one is missing or about to expire. Money asks for the second factor before it is sent, because Kagi leaves its
// scopes out of a session without one and the product would answer a missing scope with no challenge; every other mark
// is the product's to enforce (ADR 40). A product's challenge becomes ErrStepUpRequired. With the tenant's second
// factor off, only one with max_age does, since the sign-in it leads to asks the factor anyway (ADR 40); without it,
// the person could not pass the step-up and the answer goes back as it is.
type CallProduct struct {
	deps CallProductDeps
}

func NewCallProduct(deps CallProductDeps) *CallProduct {
	return &CallProduct{deps: deps}
}

func (uc *CallProduct) CallProduct(ctx context.Context, s domain.Session, r domain.ProductRequest) (*http.Response, error) {
	token, proof, err := uc.ObtainToken(ctx, s, r.Service)
	if err != nil {
		return nil, err
	}
	mfaOptional := token.IsMFAOptional()
	if r.MovesMoney && !s.HasMFA() && !mfaOptional {
		return nil, errs.New(domain.ErrStepUpRequired, r.Operation+" needs the second factor")
	}
	resp, err := uc.deps.Upstream.Send(ctx, r, token, proof)
	if err != nil {
		return nil, err
	}
	challenge, ok := findStepUpChallenge(resp)
	if !ok {
		return resp, nil
	}
	maxAge, hasMaxAge := readMaxAge(challenge)
	if !hasMaxAge && mfaOptional {
		return resp, nil
	}
	_ = resp.Body.Close()
	if !hasMaxAge {
		return nil, errs.New(domain.ErrStepUpRequired, "this action needs the second factor")
	}
	return nil, errs.Wrap(domain.ErrStepUpRequired, &domain.RecentMFA{MaxAge: maxAge}, "this action needs a recent second factor")
}

// findStepUpChallenge answers the product's insufficient_user_authentication challenge (RFC 9470).
func findStepUpChallenge(resp *http.Response) (string, bool) {
	if resp.StatusCode != http.StatusUnauthorized {
		return "", false
	}
	for _, challenge := range resp.Header.Values("WWW-Authenticate") {
		if strings.Contains(challenge, insufficientAuthentication) {
			return challenge, true
		}
	}
	return "", false
}

func readMaxAge(challenge string) (time.Duration, bool) {
	match := maxAgePattern.FindStringSubmatch(challenge)
	if match == nil {
		return 0, false
	}
	seconds, err := strconv.Atoi(match[1])
	if err != nil {
		return 0, false
	}
	return time.Duration(seconds) * time.Second, true
}

// ObtainToken answers a fresh token of the product and the signer of the session's key.
func (uc *CallProduct) ObtainToken(ctx context.Context, s domain.Session, service string) (domain.ProductToken, *auth.ProofSigner, error) {
	proof, err := buildProofSigner(s)
	if err != nil {
		return domain.ProductToken{}, nil, err
	}
	resource := domain.BuildResource(service)
	token, ok, err := uc.deps.Sessions.GetProductToken(ctx, s.IDHash, resource)
	if err != nil {
		return domain.ProductToken{}, nil, err
	}
	if ok && token.IsFresh(uc.deps.Clock.Now()) {
		return token, proof, nil
	}
	err = uc.deps.UnitOfWork.RunInTx(ctx, func(ctx context.Context) error {
		token, err = uc.refresh(ctx, s.IDHash, resource, proof)
		return err
	})
	if errs.HasCode(err, domain.ErrSessionRequired) {
		if deleteErr := uc.deps.Sessions.DeleteSession(ctx, s.IDHash); deleteErr != nil {
			return domain.ProductToken{}, nil, errors.Join(err, deleteErr)
		}
	}
	return token, proof, err
}

// refresh holds the session row while it renews: the refresh token is single use, and a second tab or replica that
// renews at the same time finds the token the first one stored (ADR 24, section 4).
func (uc *CallProduct) refresh(ctx context.Context, idHash []byte, resource string, proof *auth.ProofSigner) (domain.ProductToken, error) {
	locked, err := uc.deps.Sessions.LockSession(ctx, idHash)
	if err != nil {
		return domain.ProductToken{}, err
	}
	token, ok, err := uc.deps.Sessions.GetProductToken(ctx, idHash, resource)
	if err != nil {
		return domain.ProductToken{}, err
	}
	if ok && token.IsFresh(uc.deps.Clock.Now()) {
		return token, nil
	}
	tokens, err := uc.deps.Identity.RefreshToken(ctx, domain.RefreshRequest{TenantID: locked.TenantID, RefreshToken: locked.RefreshToken,
		Resource: resource, Proof: proof})
	if err != nil {
		return domain.ProductToken{}, err
	}
	if tokens.RefreshToken != "" && tokens.RefreshToken != locked.RefreshToken {
		if err = uc.deps.Sessions.UpdateRefreshToken(ctx, idHash, tokens.RefreshToken); err != nil {
			return domain.ProductToken{}, err
		}
	}
	token = domain.ProductToken{Resource: resource, AccessToken: tokens.AccessToken, Scopes: tokens.Scopes, ExpiresAt: tokens.ExpiresAt}
	return token, uc.deps.Sessions.SaveProductToken(ctx, idHash, token)
}

func buildProofSigner(s domain.Session) (*auth.ProofSigner, error) {
	key, err := auth.DecodeProofKey(s.ProofKey)
	if err != nil {
		return nil, err
	}
	return auth.NewProofSigner(key)
}
