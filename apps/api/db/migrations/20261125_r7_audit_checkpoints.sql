-- R7 signed audit checkpoints: periodic signed snapshots (entry count + head hash) of the hash-chained audit log.
-- ADDITIVE ONLY. Requires 20261124_r7_zero_trust.sql (schema r7). Rehearse on a disposable PostgreSQL database first;
-- do not run on production without approval.
CREATE TABLE IF NOT EXISTS r7.audit_checkpoints (
  id bigserial PRIMARY KEY,
  taken_at timestamptz NOT NULL DEFAULT now(),
  chain_count bigint NOT NULL CHECK (chain_count >= 0),
  head_hash text NOT NULL CHECK (head_hash ~ '^[a-f0-9]{64}$'),
  key_fingerprint text NOT NULL,
  signature text NOT NULL,
  UNIQUE (chain_count, head_hash)
);

CREATE OR REPLACE FUNCTION r7.audit_checkpoints_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'r7.audit_checkpoints is append-only';
END;
$$;
DROP TRIGGER IF EXISTS r7_audit_checkpoints_no_update ON r7.audit_checkpoints;
CREATE TRIGGER r7_audit_checkpoints_no_update BEFORE UPDATE OR DELETE ON r7.audit_checkpoints FOR EACH ROW EXECUTE FUNCTION r7.audit_checkpoints_append_only();
DROP TRIGGER IF EXISTS r7_audit_checkpoints_no_truncate ON r7.audit_checkpoints;
CREATE TRIGGER r7_audit_checkpoints_no_truncate BEFORE TRUNCATE ON r7.audit_checkpoints FOR EACH STATEMENT EXECUTE FUNCTION r7.audit_checkpoints_append_only();
