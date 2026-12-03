-- R7: the device's signed execution evidence for a command it already acknowledged.
-- ADDITIVE ONLY. Requires 20261124_r7_zero_trust.sql. Rehearse on a disposable PostgreSQL database first;
-- do not run on production without a reviewed schema fingerprint, a verified backup and explicit approval.
-- Validation evidence and the rollback procedure: docs/releases/verified-android-lock/MIGRATION-VALIDATION.md
--
-- An acknowledgement (r7.command_receipts) says the device handled the command. It is not proof that the operating system locked.
-- This table holds what the device observed AFTER calling the operating system, sent in a request signed with the device's
-- hardware-attested key. The server judges the evidence and stores both the evidence and its own verdict.
--
-- This file creates new objects only. It does not alter, lock or rewrite any existing table or row.
CREATE TABLE IF NOT EXISTS r7.command_results (
  command_id uuid PRIMARY KEY REFERENCES r7.commands(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('verified','not_verified')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence jsonb NOT NULL,
  evidence_hash text NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  verified_key_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Evidence is append-only:
--   UPDATE   never allowed.
--   DELETE   never allowed directly. A delete that is the foreign-key cascade of removing the command (for example removing a device
--            during account deletion) is allowed, so protecting evidence never blocks a legitimate removal of its owner's data.
--   TRUNCATE never allowed.
CREATE OR REPLACE FUNCTION r7.command_results_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'r7.command_results is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS r7_command_results_no_change ON r7.command_results;
CREATE TRIGGER r7_command_results_no_change BEFORE UPDATE OR DELETE ON r7.command_results FOR EACH ROW EXECUTE FUNCTION r7.command_results_append_only();
DROP TRIGGER IF EXISTS r7_command_results_no_truncate ON r7.command_results;
CREATE TRIGGER r7_command_results_no_truncate BEFORE TRUNCATE ON r7.command_results FOR EACH STATEMENT EXECUTE FUNCTION r7.command_results_append_only();
