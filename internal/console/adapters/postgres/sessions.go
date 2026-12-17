// Package postgres keeps the console sessions. Every secret column is a kumi-keys ciphertext bound to its column
// and to the session, so a value copied to another row does not decrypt (ADR 24, section 5).
package postgres

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys"

	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/platform/pgtx"
)

const (
	purposeProofKey     = "mado.session.dpop_key"
	purposeRefreshToken = "mado.session.refresh_token"
	purposeIDToken      = "mado.session.id_token"
	purposeAccessToken  = "mado.session.access_token"
	purposeCodeVerifier = "mado.login.code_verifier"
)

type Store struct {
	db     *pgtx.DB
	cipher keys.Cipher
}

var (
	_ domain.SessionStore      = (*Store)(nil)
	_ domain.PendingLoginStore = (*Store)(nil)
	_ domain.UnitOfWork        = (*Store)(nil)
)

func NewStore(db *pgtx.DB, cipher keys.Cipher) *Store {
	return &Store{db: db, cipher: cipher}
}

func (s *Store) RunInTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return s.db.RunInTx(ctx, fn)
}

func (s *Store) encrypt(ctx context.Context, purpose string, owner []byte, plaintext []byte) (string, error) {
	return s.cipher.Encrypt(ctx, keys.CipherContext{Purpose: purpose, TenantID: hex.EncodeToString(owner)}, plaintext)
}

func (s *Store) decrypt(ctx context.Context, purpose string, owner []byte, ciphertext string) ([]byte, error) {
	return s.cipher.Decrypt(ctx, keys.CipherContext{Purpose: purpose, TenantID: hex.EncodeToString(owner)}, ciphertext)
}

func (s *Store) InsertSession(ctx context.Context, session domain.Session) error {
	key, err := s.encrypt(ctx, purposeProofKey, session.IDHash, session.ProofKey)
	if err != nil {
		return err
	}
	refresh, err := s.encrypt(ctx, purposeRefreshToken, session.IDHash, []byte(session.RefreshToken))
	if err != nil {
		return err
	}
	idToken, err := s.encrypt(ctx, purposeIDToken, session.IDHash, []byte(session.IDToken))
	if err != nil {
		return err
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `INSERT INTO sessions (id_hash, tenant_id, area, subject, display_name, amr, csrf_token,
    dpop_jkt, dpop_key, refresh_token, id_token, created_at, last_seen_at, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
		session.IDHash, session.TenantID, string(session.Area), session.Subject, session.DisplayName, readAMR(session.AMR), session.CSRFToken,
		session.ProofKeyThumbprint, key, refresh, idToken, session.CreatedAt, session.LastSeenAt, session.ExpiresAt)
	if err != nil {
		return fmt.Errorf("insert session: %w", err)
	}
	return nil
}

func readAMR(amr []string) []string {
	if amr == nil {
		return []string{}
	}
	return amr
}

const sessionColumns = `id_hash, tenant_id, area, subject, display_name, amr, csrf_token, dpop_jkt, dpop_key, refresh_token,
    id_token, created_at, last_seen_at, expires_at`

func (s *Store) GetSession(ctx context.Context, idHash []byte) (domain.Session, error) {
	return s.readSession(ctx, `SELECT `+sessionColumns+` FROM sessions WHERE id_hash = $1`, idHash)
}

func (s *Store) LockSession(ctx context.Context, idHash []byte) (domain.Session, error) {
	if _, err := pgtx.ReadTx(ctx); err != nil {
		return domain.Session{}, err
	}
	return s.readSession(ctx, `SELECT `+sessionColumns+` FROM sessions WHERE id_hash = $1 FOR UPDATE`, idHash)
}

func (s *Store) readSession(ctx context.Context, query string, idHash []byte) (domain.Session, error) {
	var session domain.Session
	var area, key, refresh, idToken string
	err := s.db.ReadQuerier(ctx).QueryRow(ctx, query, idHash).Scan(&session.IDHash, &session.TenantID, &area, &session.Subject,
		&session.DisplayName, &session.AMR, &session.CSRFToken, &session.ProofKeyThumbprint, &key, &refresh, &idToken,
		&session.CreatedAt, &session.LastSeenAt, &session.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Session{}, errs.New(domain.ErrSessionRequired, "")
	}
	if err != nil {
		return domain.Session{}, fmt.Errorf("read session: %w", err)
	}
	session.Area = domain.Area(area)
	if session.ProofKey, err = s.decrypt(ctx, purposeProofKey, idHash, key); err != nil {
		return domain.Session{}, err
	}
	plain, err := s.decrypt(ctx, purposeRefreshToken, idHash, refresh)
	if err != nil {
		return domain.Session{}, err
	}
	session.RefreshToken = string(plain)
	if plain, err = s.decrypt(ctx, purposeIDToken, idHash, idToken); err != nil {
		return domain.Session{}, err
	}
	session.IDToken = string(plain)
	return session, nil
}

func (s *Store) UpdateRefreshToken(ctx context.Context, idHash []byte, refreshToken string) error {
	refresh, err := s.encrypt(ctx, purposeRefreshToken, idHash, []byte(refreshToken))
	if err != nil {
		return err
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `UPDATE sessions SET refresh_token = $2 WHERE id_hash = $1`, idHash, refresh)
	if err != nil {
		return fmt.Errorf("update refresh token: %w", err)
	}
	return nil
}

func (s *Store) TouchSession(ctx context.Context, idHash []byte, at time.Time) error {
	_, err := s.db.ReadQuerier(ctx).Exec(ctx, `UPDATE sessions SET last_seen_at = $2 WHERE id_hash = $1 AND last_seen_at < $2`, idHash, at)
	if err != nil {
		return fmt.Errorf("touch session: %w", err)
	}
	return nil
}

func (s *Store) DeleteSession(ctx context.Context, idHash []byte) error {
	if _, err := s.db.ReadQuerier(ctx).Exec(ctx, `DELETE FROM sessions WHERE id_hash = $1`, idHash); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

func (s *Store) GetProductToken(ctx context.Context, idHash []byte, resource string) (domain.ProductToken, bool, error) {
	token := domain.ProductToken{Resource: resource}
	var access string
	err := s.db.ReadQuerier(ctx).QueryRow(ctx, `SELECT access_token, scopes, expires_at FROM session_tokens
WHERE session_id_hash = $1 AND resource = $2`, idHash, resource).Scan(&access, &token.Scopes, &token.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ProductToken{}, false, nil
	}
	if err != nil {
		return domain.ProductToken{}, false, fmt.Errorf("read product token: %w", err)
	}
	plain, err := s.decrypt(ctx, purposeAccessToken+"."+resource, idHash, access)
	if err != nil {
		return domain.ProductToken{}, false, err
	}
	token.AccessToken = string(plain)
	return token, true, nil
}

func (s *Store) SaveProductToken(ctx context.Context, idHash []byte, t domain.ProductToken) error {
	access, err := s.encrypt(ctx, purposeAccessToken+"."+t.Resource, idHash, []byte(t.AccessToken))
	if err != nil {
		return err
	}
	scopes := t.Scopes
	if scopes == nil {
		scopes = []string{}
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `INSERT INTO session_tokens (session_id_hash, resource, access_token, scopes, expires_at)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (session_id_hash, resource) DO UPDATE SET access_token = $3, scopes = $4, expires_at = $5`,
		idHash, t.Resource, access, scopes, t.ExpiresAt)
	if err != nil {
		return fmt.Errorf("save product token: %w", err)
	}
	return nil
}

func (s *Store) DeleteExpired(ctx context.Context, now time.Time) (int64, error) {
	tag, err := s.db.ReadQuerier(ctx).Exec(ctx, `DELETE FROM sessions WHERE expires_at <= $1 OR last_seen_at <= $2`,
		now, now.Add(-domain.IdleTimeout))
	if err != nil {
		return 0, fmt.Errorf("delete expired sessions: %w", err)
	}
	return tag.RowsAffected(), nil
}

func (s *Store) InsertPendingLogin(ctx context.Context, p domain.PendingLogin) error {
	verifier, err := s.encrypt(ctx, purposeCodeVerifier, p.StateHash, []byte(p.CodeVerifier))
	if err != nil {
		return err
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `INSERT INTO pending_logins (state_hash, code_verifier, nonce, tenant_id, return_to,
    step_up_of, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		p.StateHash, verifier, p.Nonce, p.TenantID, p.ReturnTo, p.StepUpOf, p.CreatedAt)
	if err != nil {
		return fmt.Errorf("insert pending login: %w", err)
	}
	return nil
}

func (s *Store) TakePendingLogin(ctx context.Context, stateHash []byte) (domain.PendingLogin, bool, error) {
	p := domain.PendingLogin{StateHash: stateHash}
	var verifier string
	err := s.db.ReadQuerier(ctx).QueryRow(ctx, `DELETE FROM pending_logins WHERE state_hash = $1
RETURNING code_verifier, nonce, tenant_id, return_to, step_up_of, created_at`, stateHash).Scan(&verifier, &p.Nonce, &p.TenantID,
		&p.ReturnTo, &p.StepUpOf, &p.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.PendingLogin{}, false, nil
	}
	if err != nil {
		return domain.PendingLogin{}, false, fmt.Errorf("take pending login: %w", err)
	}
	plain, err := s.decrypt(ctx, purposeCodeVerifier, stateHash, verifier)
	if err != nil {
		return domain.PendingLogin{}, false, err
	}
	p.CodeVerifier = string(plain)
	return p, true, nil
}

func (s *Store) DeleteExpiredLogins(ctx context.Context, before time.Time) (int64, error) {
	tag, err := s.db.ReadQuerier(ctx).Exec(ctx, `DELETE FROM pending_logins WHERE created_at <= $1`, before)
	if err != nil {
		return 0, fmt.Errorf("delete expired logins: %w", err)
	}
	return tag.RowsAffected(), nil
}
