-- +goose Up
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A sign-in a product's challenge asked for (RFC 9470): Kagi asks the second factor whatever the tenant's policy
-- (ADR 40).
ALTER TABLE sign_in_flows ADD COLUMN step_up boolean NOT NULL DEFAULT false;
