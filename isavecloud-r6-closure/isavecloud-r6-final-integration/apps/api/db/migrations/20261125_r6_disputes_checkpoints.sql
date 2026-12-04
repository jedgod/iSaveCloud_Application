-- ADDITIVE, DISPOSABLE-DB REHEARSAL ONLY. Verify actual table names before applying.
BEGIN;
CREATE TABLE IF NOT EXISTS r6_evidence_checkpoints (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_scope text NOT NULL DEFAULT 'global',
 from_seq bigint NOT NULL,
 to_seq bigint NOT NULL,
 root_hash text NOT NULL CHECK (root_hash ~ '^[0-9a-f]{64}$'),
 signature bytea NOT NULL,
 kms_key_id text NOT NULL,
 algorithm text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_scope,from_seq,to_seq)
);
CREATE TABLE IF NOT EXISTS r6_dispute_actions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 dispute_id text NOT NULL,
 actor_id text NOT NULL,
 action text NOT NULL CHECK (action IN ('OPEN','ASSIGN','REQUEST_EVIDENCE','RESOLVE','REJECT')),
 reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION r6_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable evidence ledger: modification forbidden' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS r6_checkpoint_no_mutation ON r6_evidence_checkpoints;
CREATE TRIGGER r6_checkpoint_no_mutation BEFORE UPDATE OR DELETE ON r6_evidence_checkpoints FOR EACH ROW EXECUTE FUNCTION r6_immutable_guard();
DROP TRIGGER IF EXISTS r6_dispute_action_no_mutation ON r6_dispute_actions;
CREATE TRIGGER r6_dispute_action_no_mutation BEFORE UPDATE OR DELETE ON r6_dispute_actions FOR EACH ROW EXECUTE FUNCTION r6_immutable_guard();
COMMIT;
