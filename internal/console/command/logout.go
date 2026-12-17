package command

import (
	"context"
	"log/slog"

	"github.com/kumi-blocks/libs/kumi-core/go/clock"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

type Logout struct {
	deps LoginDeps
}

func NewLogout(deps LoginDeps) *Logout {
	return &Logout{deps: deps}
}

// Execute revokes the refresh token, ends the session and answers Kagi's logout, which ends the session of the
// login pages too. A failed revocation is logged and does not keep the person signed in.
func (uc *Logout) Execute(ctx context.Context, s domain.Session) (string, error) {
	if err := uc.deps.Identity.RevokeToken(ctx, s.TenantID, s.RefreshToken); err != nil {
		uc.deps.Logger.WarnContext(ctx, "revoke the refresh token on logout", "error", err)
	}
	if err := uc.deps.Sessions.DeleteSession(ctx, s.IDHash); err != nil {
		return "", err
	}
	state, _, err := domain.NewSecret()
	if err != nil {
		return "", err
	}
	return uc.deps.Identity.BuildLogoutURL(ctx, domain.LogoutRequest{TenantID: s.TenantID, IDToken: s.IDToken, State: state})
}

type SweepSessions struct {
	sessions domain.SessionStore
	logins   domain.PendingLoginStore
	clock    clock.Clock
	logger   *slog.Logger
}

func NewSweepSessions(sessions domain.SessionStore, logins domain.PendingLoginStore, c clock.Clock, logger *slog.Logger) *SweepSessions {
	return &SweepSessions{sessions: sessions, logins: logins, clock: c, logger: logger}
}

// Execute deletes the sessions past their 8 h or idle for 30 min, and the logins never finished.
func (uc *SweepSessions) Execute(ctx context.Context) error {
	now := uc.clock.Now()
	sessions, err := uc.sessions.DeleteExpired(ctx, now)
	if err != nil {
		return err
	}
	logins, err := uc.logins.DeleteExpiredLogins(ctx, now.Add(-domain.LoginLifetime))
	if err != nil {
		return err
	}
	if sessions+logins > 0 {
		uc.logger.InfoContext(ctx, "swept the console sessions", "sessions", sessions, "logins", logins)
	}
	return nil
}
