-- +goose Up
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A sign-in through the tenant's identity provider waits at the stage sso with the hash of Kagi's state, which the
-- callback compares before it calls Kagi (ADR 34, point 1).
-- reason: the new check admits every stage the old one did, plus sso
-- squawk-ignore ban-drop-constraint
ALTER TABLE sign_in_flows DROP CONSTRAINT sign_in_flows_stage_check;

ALTER TABLE sign_in_flows ADD CONSTRAINT sign_in_flows_stage_check
    CHECK (stage IN ('email', 'password', 'password_change', 'mfa_setup', 'mfa', 'sso')) NOT VALID;

-- reason: a sign-in lives 10 minutes, so the table holds only the sign-ins of the last minutes
-- squawk-ignore constraint-missing-not-valid
ALTER TABLE sign_in_flows VALIDATE CONSTRAINT sign_in_flows_stage_check;

ALTER TABLE sign_in_flows ADD COLUMN sso_state_hash bytea;
