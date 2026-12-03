'use strict';
/**
 * The PATPS migrations (20261201 .. 20261206) applied the way a real runner would: strictly in alphabetical order, one transaction per file, stopping at the first failure.
 * (The test helper retries failed files in passes, which hides ordering mistakes; this does not.) Used by the rehearsal script and the migration test.
 */
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '../db/migrations');
const files = () => fs.readdirSync(DIR).filter((f) => /^2026120[1-6]_.*(patps|sil_security).*\.sql$/.test(f)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); // PATPS and SIL files only: other migrations that happen to share these dates (admin workspace, user automations) are not part of this rehearsal; plain code-point order, like `LC_ALL=C sort`

async function applyStrict(client, list = files(), log = () => {}) {
  for (const file of list) {
    const started = Date.now();
    try {
      await client.query('BEGIN');
      await client.query(fs.readFileSync(path.join(DIR, file), 'utf8'));
      await client.query('COMMIT');
      log(`APPLIED  ${file} (${Date.now() - started} ms)`);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw Object.assign(new Error(`${file}: ${error.message}`), {file, code: error.code});
    }
  }
  return list;
}

const ROLLBACK = path.resolve(__dirname, '../db/rollback/patps-20261201-20261206.rollback.sql');

/** Tables, triggers and indexes these migrations must leave behind (used to verify a database after applying them). */
const EXPECTED = {
  tables: ['patps_device_ownership', 'patps_device_capabilities', 'patps_evidence_snapshots', 'patps_management_enrollments', 'patps_commands', 'patps_idempotency', 'patps_prevent_wipe_policies',
    'sil_command_nonces', 'sil_service_identities', 'sil_audit_events', 'sil_key_registry', 'sil_security_incidents', 'endpoint_security_events', 'endpoint_disk_posture', 'endpoint_security_incidents',
    'endpoint_event_reservations', 'dfe_encrypted_objects', 'sil_signed_commands', 'arpe_enrollment_events', 'arpe_management_signals', 'arpe_trust_history', 'arpe_platform_policy_receipts', 'arpe_backup_holds', 'arpe_signal_reservations',
    'arpe_notification_jobs', 'arpe_provider_bindings', 'arpe_management_attestations', 'arpe_platform_commands'],
  triggers: [['patps_evidence_snapshots', 'patps_evidence_no_change'], ['sil_audit_events', 'sil_audit_events_no_change'], ['endpoint_security_events', 'endpoint_security_events_no_change'],
    ['arpe_trust_history', 'arpe_trust_history_no_change'], ['arpe_management_signals', 'arpe_management_signals_no_change'], ['arpe_enrollment_events', 'arpe_enrollment_events_no_change'], ['arpe_management_attestations', 'arpe_management_attestations_no_change']],
  indexes: ['patps_one_active_wipe_per_device', 'endpoint_incidents_one_open_per_type', 'arpe_trust_history_device_time_idx', 'arpe_notification_jobs_due_idx', 'arpe_one_open_binding_per_device', 'arpe_one_open_command_per_kind'],
};

async function verify(db) {
  const problems = [];
  const have = new Set((await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).rows.map((r) => r.table_name));
  for (const t of EXPECTED.tables) if (!have.has(t)) problems.push(`missing table ${t}`);
  const trig = new Set((await db.query(`SELECT event_object_table || '.' || trigger_name AS k FROM information_schema.triggers`)).rows.map((r) => r.k));
  for (const [t, n] of EXPECTED.triggers) if (!trig.has(`${t}.${n}`)) problems.push(`missing trigger ${n} on ${t}`);
  const idx = new Set((await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).rows.map((r) => r.indexname));
  for (const i of EXPECTED.indexes) if (!idx.has(i)) problems.push(`missing index ${i}`);
  return problems;
}

module.exports = {DIR, files, applyStrict, verify, ROLLBACK, EXPECTED};
