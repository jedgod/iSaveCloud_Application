-- Rollback for the PATPS migrations 20261201 .. 20261206 (patps_integrated, patps_managed_wipe, sil_security_isolation, patps_rep_dfe, z_patps_engines_integration,
-- patps_arpe, patps_arpe_integration). It is NOT in db/migrations, so no runner applies it by accident.
--
-- DESTRUCTIVE: it drops tables, including SEALED EVIDENCE (patps_evidence_snapshots), the SIL audit chain, endpoint events and trust history. Take a verified backup first
-- (pg_dump -Fc) and keep it. The migrations are additive, so the application keeps working without these tables only if the PATPS routes are disabled first (revert the deploy).
-- It refuses to run unless the session says so:   SET patps.confirm_rollback = 'yes';   then run this file. Everything happens in one transaction.
BEGIN;
DO $$
BEGIN
  IF current_setting('patps.confirm_rollback', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'Refusing to roll back: run  SET patps.confirm_rollback = ''yes'';  in this session first, after taking a verified backup.';
  END IF;
END $$;

-- ARPE (20261204, 20261205)
DROP TABLE IF EXISTS arpe_platform_commands;
DROP TABLE IF EXISTS arpe_management_attestations;
DROP TABLE IF EXISTS arpe_provider_bindings;
DROP TABLE IF EXISTS arpe_notification_jobs;
DROP TABLE IF EXISTS arpe_signal_reservations;
DROP TABLE IF EXISTS arpe_backup_holds;
DROP TABLE IF EXISTS arpe_platform_policy_receipts;
DROP TABLE IF EXISTS arpe_trust_history;
DROP TABLE IF EXISTS arpe_management_signals;
DROP TABLE IF EXISTS arpe_enrollment_events;

-- SIL + REP + DFE and their integration (20261203)
DROP TABLE IF EXISTS sil_signed_commands;
DROP TABLE IF EXISTS dfe_encrypted_objects;
DROP TABLE IF EXISTS endpoint_event_reservations;
DROP TABLE IF EXISTS endpoint_security_incidents;
DROP TABLE IF EXISTS endpoint_disk_posture;
DROP TABLE IF EXISTS endpoint_security_events;
DROP TABLE IF EXISTS sil_security_incidents;
DROP TABLE IF EXISTS sil_key_registry;
DROP TABLE IF EXISTS sil_audit_events;
DROP TABLE IF EXISTS sil_service_identities;
DROP TABLE IF EXISTS sil_command_nonces;
DROP FUNCTION IF EXISTS patps_engines_reject_mutation();

-- Managed Prevent Wipe / Remote Wipe (20261202)
DROP TABLE IF EXISTS patps_prevent_wipe_policies;
DROP TABLE IF EXISTS patps_commands;
DROP TABLE IF EXISTS patps_idempotency;
DROP TABLE IF EXISTS patps_management_enrollments;

-- Integrated PATPS: ownership, capabilities, sealed evidence (20261201)
DROP TABLE IF EXISTS patps_evidence_snapshots;
DROP FUNCTION IF EXISTS patps_reject_snapshot_mutation();
DROP TABLE IF EXISTS patps_device_capabilities;
DROP TABLE IF EXISTS patps_device_ownership;
COMMIT;
