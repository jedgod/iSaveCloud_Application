const crypto = require('crypto');
const {pool} = require('../db');

const GIB = 1024n * 1024n * 1024n;
const PLAN_GB = {free: 3, basic: 10, pro: 20, enterprise: 110};
const ACTIVE_SUBSCRIPTIONS = new Set(['active', 'trialing']);
let schemaPromise;

function normalizedPlan(user) {
  const value = String(user?.plan_id || user?.plan || 'free').toLowerCase();
  if (value === 'personal') return 'basic';
  if (value === 'professional') return 'pro';
  return Object.hasOwn(PLAN_GB, value) ? value : 'free';
}

function entitlementFor(user) {
  const plan = normalizedPlan(user);
  const status = String(user?.subscription_status || 'expired').toLowerCase();
  return {
    plan,
    entitlementStatus: ACTIVE_SUBSCRIPTIONS.has(status) ? 'ACTIVE' : 'EXPIRED',
    totalBytes: BigInt(PLAN_GB[plan]) * GIB,
  };
}

function ensureBackupStorageSchema() {
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS backup_storage_ledgers (
      user_id TEXT PRIMARY KEY, used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes>=0),
      reserved_bytes BIGINT NOT NULL DEFAULT 0 CHECK (reserved_bytes>=0),
      file_count INTEGER NOT NULL DEFAULT 0 CHECK (file_count>=0), snapshot_count INTEGER NOT NULL DEFAULT 0 CHECK (snapshot_count>=0),
      last_calculated_at TIMESTAMP(3), created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS storage_reservations (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, backup_id TEXT NOT NULL, bytes BIGINT NOT NULL CHECK (bytes>0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMMITTED','RELEASED','EXPIRED')),
      expires_at TIMESTAMP(3) NOT NULL, committed_at TIMESTAMP(3), released_at TIMESTAMP(3),
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_storage_reservations_user_status ON storage_reservations(user_id,status)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_storage_reservations_backup ON storage_reservations(backup_id)');
    await pool.query(`CREATE TABLE IF NOT EXISTS backup_files (
      id TEXT PRIMARY KEY, backup_id TEXT NOT NULL, user_id TEXT NOT NULL, relative_path TEXT NOT NULL, mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL CHECK (size_bytes>=0), plaintext_hash TEXT NOT NULL, ciphertext_hash TEXT NOT NULL,
      encryption_iv TEXT NOT NULL, encryption_tag TEXT NOT NULL, object_key TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','UPLOADING','VERIFIED','FAILED')),
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_backup_files_backup_status ON backup_files(backup_id,status)');
    await pool.query(`CREATE TABLE IF NOT EXISTS backup_policies (
      user_id TEXT NOT NULL, device_id TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
      schedule TEXT NOT NULL DEFAULT '0 2 * * *', wifi_only BOOLEAN NOT NULL DEFAULT TRUE, charging_only BOOLEAN NOT NULL DEFAULT FALSE,
      minimum_battery_percent INTEGER NOT NULL DEFAULT 20 CHECK (minimum_battery_percent BETWEEN 0 AND 100),
      selected_folders JSONB NOT NULL DEFAULT '[]'::jsonb, retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 3650),
      updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,device_id))`);
    await pool.query(`ALTER TABLE backup_policies ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC', ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_result TEXT, ADD COLUMN IF NOT EXISTS last_backup_id TEXT`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_backup_policies_due ON backup_policies(next_run_at) WHERE enabled');
  })();
  return schemaPromise;
}

async function usageWithClient(client, userId, user) {
  await client.query(`UPDATE storage_reservations SET status='EXPIRED',updated_at=NOW() WHERE status='ACTIVE' AND expires_at<=NOW()`);
  const used = await client.query(`SELECT COALESCE(SUM("sizeBytes"),0)::bigint AS bytes,COUNT(*)::int AS snapshots FROM device_backups WHERE "userId"=$1 AND status='COMPLETED'`, [userId]);
  const reserved = await client.query(`SELECT COALESCE(SUM(bytes),0)::bigint AS bytes FROM storage_reservations WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
  const usedBytes = BigInt(used.rows[0]?.bytes || 0);
  const reservedBytes = BigInt(reserved.rows[0]?.bytes || 0);
  await client.query(`INSERT INTO backup_storage_ledgers(user_id,used_bytes,reserved_bytes,snapshot_count,last_calculated_at)
    VALUES($1,$2,$3,$4,NOW()) ON CONFLICT(user_id) DO UPDATE SET used_bytes=$2,reserved_bytes=$3,snapshot_count=$4,last_calculated_at=NOW(),updated_at=NOW()`,
    [userId, usedBytes.toString(), reservedBytes.toString(), Number(used.rows[0]?.snapshots || 0)]);
  const entitlement = entitlementFor(user);
  const available = entitlement.totalBytes - usedBytes - reservedBytes;
  return {...entitlement, usedBytes, reservedBytes, availableBytes: available > 0n ? available : 0n, overQuota: usedBytes > entitlement.totalBytes};
}

async function getUsage(userId, user) {
  await ensureBackupStorageSchema();
  const client = await pool.connect();
  try { return await usageWithClient(client, userId, user); } finally { client.release(); }
}

async function reserve({userId, user, backupId, bytes, ttlMinutes = 60}) {
  await ensureBackupStorageSchema();
  const amount = BigInt(bytes);
  if (amount <= 0n) throw Object.assign(new Error('Reservation size must be positive.'), {code:'INVALID_RESERVATION'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`backup-quota:${userId}`]);
    const usage = await usageWithClient(client, userId, user);
    if (usage.entitlementStatus !== 'ACTIVE') throw Object.assign(new Error('An active paid backup subscription is required.'), {code:'BACKUP_SUBSCRIPTION_REQUIRED'});
    if (usage.overQuota || amount > usage.availableBytes) throw Object.assign(new Error(`Backup quota exceeded. Available bytes: ${usage.availableBytes}.`), {code:'BACKUP_QUOTA_EXCEEDED'});
    const row = (await client.query(`INSERT INTO storage_reservations(id,user_id,backup_id,bytes,expires_at)
      VALUES($1,$2,$3,$4,NOW()+($5::text||' minutes')::interval) RETURNING *`,
      [crypto.randomUUID(), userId, backupId, amount.toString(), ttlMinutes])).rows[0];
    await client.query('COMMIT');
    return row;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

async function setStatus(reservationId, userId, status) {
  await ensureBackupStorageSchema();
  const stamp = status === 'COMMITTED' ? 'committed_at' : 'released_at';
  const result = await pool.query(`UPDATE storage_reservations SET status=$1,${stamp}=NOW(),updated_at=NOW() WHERE id=$2 AND user_id=$3 AND status='ACTIVE' RETURNING *`, [status,reservationId,userId]);
  if (!result.rows[0] && status === 'COMMITTED') throw Object.assign(new Error('Active storage reservation was not found.'), {code:'RESERVATION_NOT_ACTIVE'});
  return result.rows[0] || null;
}

function serializeUsage(usage) {
  return {plan:usage.plan,entitlementStatus:usage.entitlementStatus,totalBytes:Number(usage.totalBytes),usedBytes:Number(usage.usedBytes),reservedBytes:Number(usage.reservedBytes),availableBytes:Number(usage.availableBytes),overQuota:usage.overQuota};
}

module.exports = {commit:(id,userId)=>setStatus(id,userId,'COMMITTED'),ensureBackupStorageSchema,getUsage,release:(id,userId)=>setStatus(id,userId,'RELEASED'),reserve,serializeUsage};
