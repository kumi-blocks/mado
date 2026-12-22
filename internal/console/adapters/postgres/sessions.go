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
	purposeFlowToken    = "mado.login.flow_token"
	purposeFlowProofKey = "mado.login.dpop_key"
)

type Store struct {
	db     *pgtx.DB
	cipher keys.Cipher
}

var (
	_ domain.SessionStore    = (*Store)(nil)
	_ domain.SignInFlowStore = (*Store)(nil)
	_ domain.UnitOfWork      = (*Store)(nil)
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
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `INSERT INTO sessions (id_hash, tenant_id, area, subject, display_name, email, amr,
    csrf_token, dpop_jkt, dpop_key, refresh_token, id_token, created_at, last_seen_at, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
		session.IDHash, session.TenantID, string(session.Area), session.Subject, session.DisplayName, session.Email, readAMR(session.AMR),
		session.CSRFToken, session.ProofKeyThumbprint, key, refresh, idToken, session.CreatedAt, session.LastSeenAt, session.ExpiresAt)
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

const sessionColumns = `id_hash, tenant_id, area, subject, display_name, email, amr, csrf_token, dpop_jkt, dpop_key,
    refresh_token, id_token, created_at, last_seen_at, expires_at`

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
		&session.DisplayName, &session.Email, &session.AMR, &session.CSRFToken, &session.ProofKeyThumbprint, &key, &refresh, &idToken,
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

func (s *Store) InsertSignInFlow(ctx context.Context, f domain.SignInFlow) error {
	verifier, err := s.encrypt(ctx, purposeCodeVerifier, f.IDHash, []byte(f.CodeVerifier))
	if err != nil {
		return err
	}
	flowToken, err := s.encrypt(ctx, purposeFlowToken, f.IDHash, []byte(f.FlowToken))
	if err != nil {
		return err
	}
	key, err := s.encrypt(ctx, purposeFlowProofKey, f.IDHash, f.ProofKey)
	if err != nil {
		return err
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `INSERT INTO sign_in_flows (id_hash, csrf_token, code_verifier, nonce, dpop_key, dpop_jkt,
    email, stage, flow_token, return_to, step_up, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
		f.IDHash, f.CSRFToken, verifier, f.Nonce, key, f.ProofKeyThumbprint, f.Email, string(f.Stage), flowToken, f.ReturnTo, f.StepUp,
		f.CreatedAt)
	if err != nil {
		return fmt.Errorf("insert sign-in flow: %w", err)
	}
	return nil
}

func (s *Store) GetSignInFlow(ctx context.Context, idHash []byte) (domain.SignInFlow, bool, error) {
	f := domain.SignInFlow{IDHash: idHash}
	var verifier, key, stage, flowToken string
	err := s.db.ReadQuerier(ctx).QueryRow(ctx, `SELECT csrf_token, code_verifier, nonce, dpop_key, dpop_jkt, email, stage, flow_token,
    sso_state_hash, return_to, step_up, created_at FROM sign_in_flows WHERE id_hash = $1`, idHash).Scan(&f.CSRFToken, &verifier, &f.Nonce, &key,
		&f.ProofKeyThumbprint, &f.Email, &stage, &flowToken, &f.SSOStateHash, &f.ReturnTo, &f.StepUp, &f.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.SignInFlow{}, false, nil
	}
	if err != nil {
		return domain.SignInFlow{}, false, fmt.Errorf("read sign-in flow: %w", err)
	}
	f.Stage = domain.SignInStage(stage)
	plain, err := s.decrypt(ctx, purposeCodeVerifier, idHash, verifier)
	if err != nil {
		return domain.SignInFlow{}, false, err
	}
	f.CodeVerifier = string(plain)
	if plain, err = s.decrypt(ctx, purposeFlowToken, idHash, flowToken); err != nil {
		return domain.SignInFlow{}, false, err
	}
	f.FlowToken = string(plain)
	if f.ProofKey, err = s.decrypt(ctx, purposeFlowProofKey, idHash, key); err != nil {
		return domain.SignInFlow{}, false, err
	}
	return f, true, nil
}

func (s *Store) UpdateSignInFlow(ctx context.Context, f domain.SignInFlow) error {
	flowToken, err := s.encrypt(ctx, purposeFlowToken, f.IDHash, []byte(f.FlowToken))
	if err != nil {
		return err
	}
	_, err = s.db.ReadQuerier(ctx).Exec(ctx, `UPDATE sign_in_flows SET email = $2, stage = $3, flow_token = $4, sso_state_hash = $5
WHERE id_hash = $1`, f.IDHash, f.Email, string(f.Stage), flowToken, f.SSOStateHash)
	if err != nil {
		return fmt.Errorf("update sign-in flow: %w", err)
	}
	return nil
}

func (s *Store) DeleteSignInFlow(ctx context.Context, idHash []byte) error {
	if _, err := s.db.ReadQuerier(ctx).Exec(ctx, `DELETE FROM sign_in_flows WHERE id_hash = $1`, idHash); err != nil {
		return fmt.Errorf("delete sign-in flow: %w", err)
	}
	return nil
}

func (s *Store) DeleteExpiredSignInFlows(ctx context.Context, before time.Time) (int64, error) {
	tag, err := s.db.ReadQuerier(ctx).Exec(ctx, `DELETE FROM sign_in_flows WHERE created_at <= $1`, before)
	if err != nil {
		return 0, fmt.Errorf("delete expired sign-in flows: %w", err)
	}
	return tag.RowsAffected(), nil
}
