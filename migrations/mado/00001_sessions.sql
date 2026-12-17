-- +goose Up
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The console keeps only sessions (ADR 24, section 4). Secrets are ciphertexts of kumi-keys; ids are SHA-256 hashes.
CREATE TABLE sessions (
    id_hash       bytea       PRIMARY KEY,
    tenant_id     uuid        NOT NULL,
    area          text        NOT NULL CHECK (area IN ('tenant', 'platform')),
    subject       text        NOT NULL,
    display_name  text        NOT NULL,
    amr           text[]      NOT NULL,
    csrf_token    text        NOT NULL,
    dpop_jkt      text        NOT NULL,
    dpop_key      text        NOT NULL,
    refresh_token text        NOT NULL,
    id_token      text        NOT NULL,
    created_at    timestamptz NOT NULL,
    last_seen_at  timestamptz NOT NULL,
    expires_at    timestamptz NOT NULL
);

CREATE INDEX sessions_expires_at ON sessions (expires_at);

CREATE INDEX sessions_last_seen_at ON sessions (last_seen_at);

CREATE TABLE session_tokens (
    session_id_hash bytea       NOT NULL REFERENCES sessions (id_hash) ON DELETE CASCADE,
    resource        text        NOT NULL,
    access_token    text        NOT NULL,
    scopes          text[]      NOT NULL,
    expires_at      timestamptz NOT NULL,
    PRIMARY KEY (session_id_hash, resource)
);

CREATE TABLE pending_logins (
    state_hash    bytea       PRIMARY KEY,
    code_verifier text        NOT NULL,
    nonce         text        NOT NULL,
    tenant_id     uuid        NOT NULL,
    return_to     text        NOT NULL,
    step_up_of    bytea,
    created_at    timestamptz NOT NULL
);

CREATE INDEX pending_logins_created_at ON pending_logins (created_at);
