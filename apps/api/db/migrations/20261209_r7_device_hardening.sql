-- R7: anti-theft device hardening policy (Android Device Owner restrictions) with separate requested / applied / read-back evidence.
-- ADDITIVE ONLY. Requires 20261124_r7_zero_trust.sql. Rehearse on a disposable PostgreSQL database; do not run on a shared database without a
-- verified backup and explicit approval.
--
-- r7.hardening_policies holds what the OWNER asked for (one row per device, versioned).
-- r7.hardening_reports holds what the DEVICE reported (append-only): whether Android accepted each change and what Android itself returned
-- when the agent read the restriction back. The server records its own verdict next to the evidence. A restriction is never shown as
-- active because a command was sent or because Android accepted a call; see apps/api/src/r7/hardening.cjs.
CREATE TABLE IF NOT EXISTS r7.hardening_policies (
  device_id text PRIMARY KEY,
  owner_id text NOT NULL,
  restrictions jsonb NOT NULL DEFAULT '[]'::jsonb,
  removed jsonb NOT NULL DEFAULT '[]'::jsonb,
  frp_accounts jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  requested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS r7.hardening_reports (
  id bigserial PRIMARY KEY,
  device_id text NOT NULL,
  policy_version integer NOT NULL,
  management_mode text NOT NULL CHECK (management_mode IN ('DEVICE_OWNER','DEVICE_ADMIN','PROFILE_OWNER')),
  report jsonb NOT NULL,
  verdict jsonb NOT NULL,
  verified_key_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS r7_hardening_reports_device ON r7.hardening_reports(device_id, id DESC);

CREATE OR REPLACE FUNCTION r7.hardening_reports_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'r7.hardening_reports is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS r7_hardening_reports_no_change ON r7.hardening_reports;
CREATE TRIGGER r7_hardening_reports_no_change BEFORE UPDATE OR DELETE ON r7.hardening_reports FOR EACH ROW EXECUTE FUNCTION r7.hardening_reports_append_only();
DROP TRIGGER IF EXISTS r7_hardening_reports_no_truncate ON r7.hardening_reports;
CREATE TRIGGER r7_hardening_reports_no_truncate BEFORE TRUNCATE ON r7.hardening_reports FOR EACH STATEMENT EXECUTE FUNCTION r7.hardening_reports_append_only();
