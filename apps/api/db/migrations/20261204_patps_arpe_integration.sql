-- ARPE (anti-reset protection) integration. Additive; sits beside 20261204_patps_arpe.sql (the package's own tables, unchanged).
-- Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.

-- A device that is quarantined (reset or tamper suspected) keeps its cloud backups: this records the hold. Nothing in this repository deletes device backups today;
-- any future retention job must honour an active hold.
CREATE TABLE IF NOT EXISTS arpe_backup_holds (
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  held_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  released_at timestamptz,
  PRIMARY KEY (tenant_id, device_id)
);

-- A device-reported signal id can be used once (replay protection), reserved in the same transaction as the signal.
CREATE TABLE IF NOT EXISTS arpe_signal_reservations (
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  signal_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, device_id, signal_id)
);

-- Trust history, security signals and enrollment events are evidence: append-only.
DROP TRIGGER IF EXISTS arpe_trust_history_no_change ON arpe_trust_history;
CREATE TRIGGER arpe_trust_history_no_change BEFORE UPDATE OR DELETE ON arpe_trust_history FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();
DROP TRIGGER IF EXISTS arpe_management_signals_no_change ON arpe_management_signals;
CREATE TRIGGER arpe_management_signals_no_change BEFORE UPDATE OR DELETE ON arpe_management_signals FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();
DROP TRIGGER IF EXISTS arpe_enrollment_events_no_change ON arpe_enrollment_events;
CREATE TRIGGER arpe_enrollment_events_no_change BEFORE UPDATE OR DELETE ON arpe_enrollment_events FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();

CREATE INDEX IF NOT EXISTS arpe_trust_history_device_time_idx ON arpe_trust_history (tenant_id, device_id, created_at DESC);
