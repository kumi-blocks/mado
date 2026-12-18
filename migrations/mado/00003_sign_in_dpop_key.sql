-- +goose Up
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The DPoP key of the session is born with the sign-in, and Kagi binds the code to its thumbprint (ADR 34, point 1;
-- ADR 31): the flow keeps the key sealed like the PKCE verifier. A sign-in in flight has no key, so it starts over.
DELETE FROM sign_in_flows;

ALTER TABLE sign_in_flows ADD COLUMN dpop_key text NOT NULL DEFAULT '';

ALTER TABLE sign_in_flows ADD COLUMN dpop_jkt text NOT NULL DEFAULT '';
