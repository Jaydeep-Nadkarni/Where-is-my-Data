-- 0001 foundation: extensions and shared helpers only. Domain tables arrive with their modules (Phase 2+).

-- gen_random_uuid() is built into PostgreSQL 13+; pgcrypto is kept for digest() used by audit hash chains.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
-- Case-insensitive text for email addresses.
CREATE EXTENSION IF NOT EXISTS citext;

-- Trigger function that rejects UPDATE and DELETE. Attached to append-only tables
-- (consent_events, audit_events) when those are created.
CREATE OR REPLACE FUNCTION wimd_reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- Trigger function that maintains updated_at columns.
CREATE OR REPLACE FUNCTION wimd_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
