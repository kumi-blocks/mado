-- +goose Up
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The console signs in on its own screen through Kagi's API (ADR 30): a sign-in in flight keeps Kagi's flow token,
-- the email and the stage, and the session keeps the email to fill the sign-in again after MADO-0001.
-- reason: a pending login lives 10 minutes and the authorize redirect that read this table is gone from the binary
-- squawk-ignore ban-drop-table
DROP TABLE pending_logins;

CREATE TABLE sign_in_flows (
    id_hash       bytea       PRIMARY KEY,
    csrf_token    text        NOT NULL,
    code_verifier text        NOT NULL,
    nonce         text        NOT NULL,
    email         text        NOT NULL,
    stage         text        NOT NULL CHECK (stage IN ('email', 'password', 'password_change', 'mfa_setup', 'mfa')),
    flow_token    text        NOT NULL,
    return_to     text        NOT NULL,
    created_at    timestamptz NOT NULL
);

CREATE INDEX sign_in_flows_created_at ON sign_in_flows (created_at);

ALTER TABLE sessions ADD COLUMN email text NOT NULL DEFAULT '';
