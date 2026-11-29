const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth, requireFeature} = require('../middleware/auth');
const quota = require('../services/backup-quota');
const {requireRecentAuthentication} = require('../lib/recent-auth');
const {NOT_ON_HOLD_SQL, assertNotOnLegalHold, legalHoldResponse} = require('../lib/legal-hold');
const objectStorage = require('../services/backup-object-storage');
const schedule = require('../services/backup-schedule');

const router = Router();
const ACTIVE_CASE_STATUSES = ['OPEN', 'TRACKING', 'POLICE_REPORTED'];
const HASH = /^[a-f0-9]{64}$/i;
const STREAMING_FORMAT = 'ISCENC01';
const MIN_CHUNK_SIZE = 64 * 1024;
const MAX_CHUNK_SIZE = 16 * 1024 * 1024;

function isEightByteBase64(value) {
  try {
    return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, 'base64').length === 8;
  } catch {
    return false;
  }
}

function errorResponse(res, error, fallback = 'Backup operation failed.') {
  const rawCode = String(error?.code || '');
  const known = /^(BACKUP_|LEGAL_HOLD)/.test(rawCode);
  const code = known ? rawCode : 'BACKUP_OPERATION_FAILED';
  const status = code === 'BACKUP_QUOTA_EXCEEDED' ? 402 :
    code === 'BACKUP_SUBSCRIPTION_REQUIRED' ? 402 :
    code === 'BACKUP_STORAGE_NOT_CONFIGURED' ? 503 : 400;
  // Only our own BACKUP_* errors carry a client-safe message; anything else (database, storage SDK, filesystem) gets the fallback.
  return res.status(status).json({code, error: known ? (error?.message || fallback) : fallback});
}

function requireIdempotency(req, res, next) {
  const key = String(req.header('idempotency-key') || '');
  if (key.length < 16 || key.length > 200) {
    return res.status(409).json({code:'IDEMPOTENCY_KEY_REQUIRED',error:'A valid Idempotency-Key is required.'});
  }
  req.idempotencyKey = key;
  next();
}

async function verifyPassword(password, storedHash) {
  const [salt, expectedHash] = String(storedHash || '').split(':');
  if (!salt || !expectedHash || !password) return false;
  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 64, (error, key) => error ? reject(error) : resolve(key));
  });
  const expected = Buffer.from(expectedHash, 'hex');
  const actual = Buffer.from(derived);
  return expected.length === actual.length && expected.length > 0 && crypto.timingSafeEqual(expected, actual);
}

async function requireStepUp(req, res, next) {
  try {
    const row = (await pool.query('SELECT password_hash FROM users WHERE id::text=$1', [req.auth.userId])).rows[0];
    if (!row || !(await verifyPassword(req.body?.currentPassword, row.password_hash))) {
      return res.status(403).json({code:'STEP_UP_REQUIRED',error:'Confirm the account password before emergency backup or restore.'});
    }
    next();
  } catch {
    res.status(503).json({code:'STEP_UP_UNAVAILABLE',error:'Step-up authentication is unavailable.'});
  }
}

async function ensureCommandSchema() {
  await pool.query(`ALTER TABLE device_commands ADD COLUMN IF NOT EXISTS nonce TEXT,
    ADD COLUMN IF NOT EXISTS server_signature TEXT, ADD COLUMN IF NOT EXISTS result_signature TEXT,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP(3), ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_device_commands_nonce ON device_commands(nonce) WHERE nonce IS NOT NULL');
}

function commandPem(name, defaultFile) {
  const inline = String(process.env[name] || '').replace(/\\n/g, '\n').trim();
  if (inline) return inline;
  const configuredPath = String(process.env[`${name}_PATH`] || '').trim();
  const filePath = configuredPath
    ? path.resolve(process.cwd(), configuredPath)
    : path.resolve(__dirname, '../../secrets', defaultFile);
  try { return fs.readFileSync(filePath, 'utf8'); }
  catch { throw Object.assign(new Error(`${name} is not configured.`), {code:'COMMAND_SIGNING_NOT_CONFIGURED'}); }
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signedCommand({commandId, deviceId, type, nonce, expiresAt, parameters, idempotencyKey}) {
  const payload = {commandId,deviceId,type,nonce,expiresAt:expiresAt.toISOString(),parameters,idempotencyKey};
  const privateKey = commandPem('BACKUP_COMMAND_PRIVATE_KEY_PEM', 'backup-private.pem');
  const publicKey = commandPem('BACKUP_COMMAND_PUBLIC_KEY_PEM', 'backup-public.pem');
  const issuer = String(process.env.BACKUP_COMMAND_ISSUER || process.env.PUBLIC_API_URL || 'http://localhost:4111').replace(/\/$/, '');
  const now = Math.floor(Date.now()/1000);
  const header = {alg:'RS256',typ:'JWT',kid:crypto.createHash('sha256').update(publicKey).digest('base64url').slice(0,24)};
  const claims = {...payload,iss:issuer,aud:`device:${deviceId}`,iat:now,exp:Math.floor(expiresAt.getTime()/1000),jti:nonce};
  const signingInput = `${base64UrlJson(header)}.${base64UrlJson(claims)}`;
  const signature = crypto.sign('RSA-SHA256',Buffer.from(signingInput),privateKey).toString('base64url');
  return {payload,signature:`${signingInput}.${signature}`};
}

router.get('/backup-command-public-key', (_req,res) => {
  try {
    const publicKey=commandPem('BACKUP_COMMAND_PUBLIC_KEY_PEM','backup-public.pem');
    res.json({algorithm:'RS256',issuer:String(process.env.BACKUP_COMMAND_ISSUER||process.env.PUBLIC_API_URL||'http://localhost:4111').replace(/\/$/,''),publicKey,fingerprint:crypto.createHash('sha256').update(publicKey).digest('base64url')});
  } catch(error) { errorResponse(res,error,'Backup command verification key is unavailable.'); }
});

router.use('/storage', requireAuth);
router.use('/backups', requireAuth, (req, _res, next) => {
  req.headers['x-user-id'] = req.auth.userId;
  next();
});
router.use('/recovery/cases/:caseId/emergency-backup', requireAuth);

router.get('/storage/usage', async (req, res) => {
  try { res.json(quota.serializeUsage(await quota.getUsage(req.auth.userId, req.user))); }
  catch (error) { errorResponse(res, error, 'Unable to load backup storage usage.'); }
});

router.get('/backups/readiness', async (req, res) => {
  try {
    await quota.ensureBackupStorageSchema();
    const usage = await quota.getUsage(req.auth.userId, req.user);
    const [devicesResult, backupsResult, policyResult] = await Promise.all([
      pool.query(`SELECT id, name, type, model, status, trust_status, "updatedAt",
        COALESCE("storageTotalGb", 0) AS storage_total_gb,
        COALESCE("storageUsedGb", 0) AS storage_used_gb
        FROM devices WHERE "userId"=$1 ORDER BY "updatedAt" DESC`, [req.auth.userId]),
      pool.query(`SELECT id, status, "completedAt", "createdAt", metadata
        FROM device_backups WHERE "userId"=$1 ORDER BY "createdAt" DESC`, [req.auth.userId]),
      pool.query(`SELECT enabled, schedule, next_run_at, device_id FROM backup_policies WHERE user_id=$1 AND enabled=TRUE ORDER BY next_run_at ASC NULLS LAST LIMIT 1`, [req.auth.userId]),
    ]);
    const devices = devicesResult.rows;
    const backups = backupsResult.rows;
    const eligible = devices.filter(device =>
      String(device.trust_status || '').toLowerCase() === 'verified' &&
      !['MISSING', 'STOLEN', 'WIPED', 'PENDING_WIPE', 'REMOVED', 'SUSPENDED'].includes(String(device.status || '').toUpperCase())
    );
    const completed = backups.filter(backup => backup.status === 'COMPLETED');
    const verified = completed.filter(backup => Boolean(backup.metadata?.objectVerifiedAt || backup.metadata?.manifestHash));
    const lastSuccessful = completed[0]?.completedAt || completed[0]?.createdAt || null;
    const policy = policyResult.rows[0] || null;
    let score = 20;
    if (eligible.length) score += 20;
    if (lastSuccessful) score += 25;
    if (verified.length) score += 20;
    if (policy) score += 10;
    if (usage.entitlementStatus === 'ACTIVE' && !usage.overQuota && usage.availableBytes > 0n) score += 5;
    const blockingIssues = [];
    if (usage.entitlementStatus !== 'ACTIVE') blockingIssues.push('An active backup subscription is required.');
    if (usage.overQuota || usage.availableBytes <= 0n) blockingIssues.push('No purchased backup storage is available.');
    if (!eligible.length) blockingIssues.push('Register and verify at least one eligible source device.');
    res.json({
      score: Math.min(100, score),
      plan: String(req.user?.plan_id || 'free').toLowerCase(),
      totalDevices: devices.length,
      eligibleDevices: eligible.length,
      encryptionReady: true,
      automaticBackupEnabled: Boolean(policy),
      lastSuccessfulBackup: lastSuccessful,
      nextScheduledBackup: policy?.next_run_at ? new Date(policy.next_run_at).toISOString() : null,
      nextScheduledDescription: policy ? schedule.describeSchedule(policy.schedule) : null,
      restoreTestStatus: verified.length ? 'PASSED' : 'NOT_RUN',
      backupSuccessRate: backups.length ? Math.round((completed.length / backups.length) * 100) : 0,
      protectedFiles: completed.reduce((sum, backup) => sum + Number(backup.metadata?.fileCount || 0), 0),
      blockingIssues,
      usage: quota.serializeUsage(usage),
    });
  } catch (error) { errorResponse(res, error, 'Unable to calculate backup readiness.'); }
});

router.get('/backups/eligible-source-devices', async (req, res) => {
  try {
    const result = await pool.query(`SELECT id, name, type, model, status, trust_status,
      os_family, os_version, "updatedAt", COALESCE("storageTotalGb",0) AS storage_total_gb,
      COALESCE("storageUsedGb",0) AS storage_used_gb
      FROM devices WHERE "userId"=$1 ORDER BY "updatedAt" DESC`, [req.auth.userId]);
    const devices = result.rows.map(device => {
      const exclusions = [];
      if (String(device.trust_status || '').toLowerCase() !== 'verified') exclusions.push('Device trust verification is required');
      if (['MISSING','STOLEN','WIPED','PENDING_WIPE','REMOVED','SUSPENDED'].includes(String(device.status || '').toUpperCase())) exclusions.push(`Device status is ${device.status}`);
      return {
        id: device.id,
        name: device.name,
        platform: device.os_family || device.type || 'Unknown',
        model: device.model,
        status: device.status,
        trustStatus: device.trust_status || 'pending',
        lastSeen: device.updatedAt,
        availableBytes: Math.max(0, Number(device.storage_total_gb - device.storage_used_gb) * 1024 * 1024 * 1024),
        backupAgentStatus: String(device.status || '').toUpperCase() === 'ONLINE' ? 'ONLINE' : 'OFFLINE',
        permissionStatus: 'MANAGED_BY_DEVICE',
        eligible: exclusions.length === 0,
        exclusions,
      };
    });
    res.json({devices});
  } catch (error) { errorResponse(res, error, 'Unable to load eligible source devices.'); }
});

router.get('/backups/eligible-destination-devices', async (req, res) => {
  try {
    const backupId = String(req.query.backupId || req.query.snapshotId || '');
    const backup = (await pool.query(`SELECT id, "deviceId", "sizeBytes" FROM device_backups WHERE id=$1 AND "userId"=$2`, [backupId, req.auth.userId])).rows[0];
    if (!backup) return res.status(404).json({error:'Backup snapshot was not found.'});
    const activeCases = await pool.query(`SELECT "deviceId" FROM recovery_cases_v2 WHERE "userId"=$1 AND status=ANY($2)`, [req.auth.userId, ACTIVE_CASE_STATUSES]).catch(() => ({rows:[]}));
    const activeDeviceIds = new Set(activeCases.rows.map(row => row.deviceId));
    const devices = (await pool.query(`SELECT id, name, type, model, status, trust_status, "updatedAt",
      COALESCE("storageTotalGb",0) AS storage_total_gb, COALESCE("storageUsedGb",0) AS storage_used_gb
      FROM devices WHERE "userId"=$1 ORDER BY "updatedAt" DESC`, [req.auth.userId])).rows.map(device => {
      const availableBytes = Math.max(0, Number(device.storage_total_gb - device.storage_used_gb) * 1024 * 1024 * 1024);
      const exclusions = [];
      if (device.id === backup.deviceId) exclusions.push('Source device cannot be the restore destination');
      if (String(device.trust_status || '').toLowerCase() !== 'verified') exclusions.push('Destination is not verified');
      if (activeDeviceIds.has(device.id)) exclusions.push('Device has an active recovery case');
      if (availableBytes < Number(backup.sizeBytes || 0)) exclusions.push('Insufficient destination storage');
      if (['MISSING','STOLEN','WIPED','PENDING_WIPE','REMOVED','SUSPENDED'].includes(String(device.status || '').toUpperCase())) exclusions.push(`Device status is ${device.status}`);
      return {id:device.id,name:device.name,platform:device.type,model:device.model,status:device.status,trustStatus:device.trust_status||'pending',lastSeen:device.updatedAt,availableBytes,eligible:exclusions.length===0,exclusions};
    });
    res.json({eligible:devices.filter(device=>device.eligible),excluded:devices.filter(device=>!device.eligible)});
  } catch (error) { errorResponse(res, error, 'Unable to load eligible restore destinations.'); }
});

router.get('/backups/policies', async (req, res) => {
  try {
    await quota.ensureBackupStorageSchema();
    const result = await pool.query(`
      SELECT
        p.*,
        d.name AS device_name,
        d.type AS device_type,
        d.model AS device_model,
        d.status AS device_status,
        d.trust_status AS device_trust_status,
        (SELECT b.status::text FROM device_backups b WHERE b.id=p.last_backup_id) AS last_backup_status
      FROM backup_policies p
      JOIN devices d ON d.id=p.device_id AND d."userId"=p.user_id
      WHERE p.user_id=$1
      ORDER BY p.updated_at DESC
    `, [req.auth.userId]);
    res.json({
      policies: result.rows.map(row => ({
        id: row.id,
        deviceId: row.device_id,
        deviceName: row.device_name,
        deviceType: row.device_type,
        deviceModel: row.device_model,
        deviceStatus: row.device_status,
        deviceTrustStatus: row.device_trust_status,
        enabled: row.enabled,
        schedule: row.schedule,
        wifiOnly: row.wifi_only,
        chargingOnly: row.charging_only,
        minimumBatteryPercent: row.minimum_battery_percent,
        selectedFolders: row.selected_folders || [],
        retentionDays: row.retention_days,
        timezone: row.timezone || 'UTC',
        description: schedule.describeSchedule(row.schedule),
        nextRunAt: row.enabled && row.next_run_at ? new Date(row.next_run_at).toISOString() : null,
        lastRunAt: row.last_run_at ? new Date(row.last_run_at).toISOString() : null,
        lastResult: row.last_result || null,
        lastBackupStatus: row.last_backup_status || null,
        updatedAt: row.updated_at,
      })),
    });
  } catch (error) { errorResponse(res, error, 'Unable to load scheduled backup policies.'); }
});

// Applying a hold only reduces what can be destroyed; RELEASING one needs recent step-up (MFA-level on MFA accounts).
const releaseNeedsStepUp = (req, res, next) => (req.body?.enabled === true ? next() : requireRecentAuthentication(req, res, next));

router.patch('/backups/:backupId/legal-hold', requireFeature('backup:team'), releaseNeedsStepUp, async (req, res) => {
  try {
    const enabled = req.body?.enabled === true;
    const result = await pool.query(`UPDATE device_backups
      SET metadata=COALESCE(metadata,'{}'::jsonb)||$1::jsonb, "updatedAt"=NOW()
      WHERE id=$2 AND "userId"=$3 RETURNING id, metadata`,
      [JSON.stringify({legalHold:enabled,legalHoldUpdatedAt:new Date().toISOString()}), req.params.backupId, req.auth.userId]);
    if (!result.rows[0]) return res.status(404).json({error:'Backup snapshot was not found.'});
    await pool.query(`INSERT INTO device_audit_logs(id,"userId",action,severity,metadata,"createdAt") VALUES($1,$2,$3,'WARNING',$4::jsonb,NOW())`,[crypto.randomUUID(),req.auth.userId,enabled?'BACKUP_LEGAL_HOLD_SET':'BACKUP_LEGAL_HOLD_RELEASED',JSON.stringify({backupId:req.params.backupId})]);
    res.json({id:result.rows[0].id,legalHold:enabled,metadata:result.rows[0].metadata});
  } catch (error) { errorResponse(res, error, 'Unable to update legal hold.'); }
});

router.post('/backups/:backupId/test-restore', requireFeature('backup:basic'), async (req, res) => {
  try {
    const backup = (await pool.query(`SELECT id, status, encrypted, checksum, metadata, "sizeBytes", "completedAt"
      FROM device_backups WHERE id=$1 AND "userId"=$2`, [req.params.backupId, req.auth.userId])).rows[0];
    if (!backup) return res.status(404).json({error:'Backup snapshot was not found.'});
    const files = (await pool.query(`SELECT COUNT(*)::int AS count,
      COUNT(*) FILTER (WHERE status='VERIFIED')::int AS verified_count
      FROM backup_files WHERE backup_id=$1 AND user_id=$2`, [backup.id, req.auth.userId])).rows[0];
    const manifestValid = Boolean(backup.metadata?.manifestHash || backup.checksum);
    const objectIntegrity = Number(files.count || 0) > 0 && Number(files.count) === Number(files.verified_count);
    const passed = backup.status === 'COMPLETED' && backup.encrypted === true && manifestValid && objectIntegrity;
    await pool.query(`UPDATE device_backups SET metadata=COALESCE(metadata,'{}'::jsonb)||$1::jsonb, "updatedAt"=NOW()
      WHERE id=$2 AND "userId"=$3`, [JSON.stringify({restoreTestStatus:passed?'PASSED':'FAILED',restoreTestedAt:new Date().toISOString()}), backup.id, req.auth.userId]);
    res.status(passed ? 200 : 409).json({backupId:backup.id,passed,checks:{snapshotReady:backup.status==='COMPLETED',encrypted:backup.encrypted===true,manifestValid,objectIntegrity,verifiedFiles:Number(files.verified_count||0)}});
  } catch (error) { errorResponse(res, error, 'Unable to test restore readiness.'); }
});

router.get('/backups/policy/:deviceId', async (req, res) => {
  try {
    await quota.ensureBackupStorageSchema();
    const owned = await pool.query('SELECT id FROM devices WHERE id=$1 AND "userId"=$2', [req.params.deviceId,req.auth.userId]);
    if (!owned.rows[0]) return res.status(404).json({error:'Device not found'});
    const result = await pool.query('SELECT * FROM backup_policies WHERE user_id=$1 AND device_id=$2', [req.auth.userId,req.params.deviceId]);
    const row=result.rows[0];
    res.json(row ? {deviceId:row.device_id,enabled:row.enabled,schedule:row.schedule,description:schedule.describeSchedule(row.schedule),timezone:row.timezone||'UTC',wifiOnly:row.wifi_only,chargingOnly:row.charging_only,minimumBatteryPercent:row.minimum_battery_percent,selectedFolders:row.selected_folders||[],retentionDays:row.retention_days,nextRunAt:row.enabled&&row.next_run_at?new Date(row.next_run_at).toISOString():null,lastRunAt:row.last_run_at?new Date(row.last_run_at).toISOString():null,lastResult:row.last_result||null,configured:true}
      : {deviceId:req.params.deviceId,enabled:false,schedule:'0 2 * * *',description:schedule.describeSchedule('0 2 * * *'),timezone:'UTC',wifiOnly:true,chargingOnly:false,minimumBatteryPercent:20,selectedFolders:[],retentionDays:30,nextRunAt:null,lastRunAt:null,lastResult:null,configured:false});
  } catch (error) { errorResponse(res,error,'Unable to load backup policy.'); }
});

router.put('/backups/policy/:deviceId', requireFeature('backup:basic'), async (req, res) => {
  try {
    await quota.ensureBackupStorageSchema();
    const owned = await pool.query('SELECT id FROM devices WHERE id=$1 AND "userId"=$2', [req.params.deviceId,req.auth.userId]);
    if (!owned.rows[0]) return res.status(404).json({error:'Device not found'});
    const battery = Math.max(0,Math.min(100,Number(req.body?.minimumBatteryPercent ?? 20)));
    const retention = Math.max(1,Math.min(3650,Number(req.body?.retentionDays ?? 30)));
    const folders = Array.isArray(req.body?.selectedFolders) ? req.body.selectedFolders.map(String).slice(0,100) : [];
    const scheduleText = String(req.body?.schedule||'0 2 * * *').trim().slice(0,100);
    if (!schedule.parseSchedule(scheduleText)) return res.status(400).json({code:'BACKUP_SCHEDULE_INVALID',error:'Choose a daily, weekly or every-few-hours schedule.'});
    const timezone = String(req.body?.timezone||'UTC').slice(0,64);
    if (!schedule.validTimezone(timezone)) return res.status(400).json({code:'BACKUP_SCHEDULE_INVALID',error:'The time zone is not recognised.'});
    const enabled = req.body?.enabled!==false;
    const next = enabled ? schedule.nextRun(scheduleText,new Date(),timezone) : null;
    const row = (await pool.query(`INSERT INTO backup_policies(user_id,device_id,enabled,schedule,wifi_only,charging_only,minimum_battery_percent,selected_folders,retention_days,timezone,next_run_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11) ON CONFLICT(user_id,device_id) DO UPDATE SET enabled=$3,schedule=$4,wifi_only=$5,charging_only=$6,minimum_battery_percent=$7,selected_folders=$8::jsonb,retention_days=$9,timezone=$10,next_run_at=$11,updated_at=NOW() RETURNING *`,
      [req.auth.userId,req.params.deviceId,enabled,scheduleText,req.body?.wifiOnly!==false,req.body?.chargingOnly===true,battery,JSON.stringify(folders),retention,timezone,next])).rows[0];
    await pool.query(`INSERT INTO device_audit_logs(id,"userId","deviceId",action,severity,metadata,"createdAt") VALUES($1,$2,$3,'BACKUP_SCHEDULE_UPDATED','INFO',$4::jsonb,NOW())`,[crypto.randomUUID(),req.auth.userId,req.params.deviceId,JSON.stringify({enabled,schedule:scheduleText,timezone})]).catch(()=>undefined);
    res.json({deviceId:row.device_id,enabled:row.enabled,schedule:row.schedule,description:schedule.describeSchedule(row.schedule),timezone:row.timezone,wifiOnly:row.wifi_only,chargingOnly:row.charging_only,minimumBatteryPercent:row.minimum_battery_percent,retentionDays:row.retention_days,nextRunAt:row.enabled&&row.next_run_at?new Date(row.next_run_at).toISOString():null,configured:true});
  } catch (error) { errorResponse(res,error,'Unable to save backup policy.'); }
});

router.post('/backups/upload-sessions', requireFeature('backup:basic'), requireIdempotency, async (req, res) => {
  const backupId = String(req.body?.backupId || crypto.randomUUID());
  const deviceId = String(req.body?.deviceId || '');
  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  const wrappedKey = String(req.body?.clientWrappedKey || '');
  let reservation;
  try {
    await quota.ensureBackupStorageSchema();
    if (!deviceId || files.length < 1 || files.length > 10000) return res.status(400).json({error:'A device and 1-10,000 encrypted files are required.'});
    // The server must never hold a usable backup key. Accept only a key fingerprint ('fp1:' + SHA-256 hex) or a key already wrapped for a recoverable recipient ('wrap1:' + base64); a raw key is refused.
    if (!/^(fp1:[0-9a-f]{64}|wrap1:[A-Za-z0-9+/=_-]{48,})$/.test(wrappedKey)) return res.status(400).json({code:'WRAPPED_KEY_REQUIRED',error:'Send a key fingerprint or a wrapped key, never the raw backup key.'});
    const device = (await pool.query(`SELECT id FROM devices WHERE id=$1 AND "userId"=$2 AND lower(COALESCE(trust_status,''))='verified'`, [deviceId,req.auth.userId])).rows[0];
    if (!device) return res.status(404).json({error:'Verified source device was not found.'});
    const normalized = files.map((file,index) => ({
      id:crypto.randomUUID(),path:String(file.path||file.relativePath||''),displayName:String(file.displayName||file.path||file.relativePath||''),mimeType:String(file.mimeType||'application/octet-stream'),
      plaintextSize:Number(file.plaintextSizeBytes),encryptedSize:Number(file.encryptedSizeBytes),plaintextHash:String(file.plaintextHash||''),encryptedHash:String(file.encryptedHash||''),
      format:String(file.encryptionFormat||''),chunkSize:Number(file.encryptionChunkSize),noncePrefix:String(file.noncePrefixBase64||''),objectKey:`users/${req.auth.userId}/backups/${backupId}/${index}-${crypto.randomUUID()}`,
    }));
    const invalid = normalized.find(file => !file.path || file.path.length>2048 || !file.displayName || file.displayName.length>512 || file.mimeType.length>255 ||
      !Number.isSafeInteger(file.plaintextSize) || file.plaintextSize<0 || !Number.isSafeInteger(file.encryptedSize) || file.encryptedSize<=0 ||
      !HASH.test(file.plaintextHash) || !HASH.test(file.encryptedHash) || file.format!==STREAMING_FORMAT ||
      !Number.isSafeInteger(file.chunkSize) || file.chunkSize<MIN_CHUNK_SIZE || file.chunkSize>MAX_CHUNK_SIZE || !isEightByteBase64(file.noncePrefix));
    if (invalid) return res.status(400).json({code:'INVALID_ENCRYPTED_MANIFEST',error:'Every file requires valid ISCENC01 sizes, plaintext/encrypted SHA-256 hashes, chunk size, and nonce-prefix metadata.'});
    const maxFile = Number(process.env.MAX_BACKUP_FILE_BYTES || 5*1024*1024*1024);
    if (normalized.some(file=>file.encryptedSize>maxFile)) return res.status(413).json({code:'FILE_TOO_LARGE',error:'An encrypted backup file exceeds the configured limit.'});
    const total = normalized.reduce((sum,file)=>sum+BigInt(file.encryptedSize),0n);
    const maxSnapshot = BigInt(process.env.MAX_BACKUP_SNAPSHOT_BYTES || 110*1024*1024*1024);
    if (total>maxSnapshot) return res.status(413).json({code:'SNAPSHOT_TOO_LARGE',error:'The backup snapshot exceeds the configured limit.'});
    const existingBackup = (await pool.query('SELECT * FROM device_backups WHERE id=$1 AND "userId"=$2', [backupId,req.auth.userId])).rows[0];
    if (existingBackup && existingBackup.status !== 'QUEUED') return res.status(409).json({code:'BACKUP_ALREADY_EXISTS',error:'This backup request was already accepted.',backupId,status:existingBackup.status});
    // An upload that attaches to a queued desktop request must come from the device the request was for, and before that request expired (it lives for one hour).
    if (existingBackup && String(existingBackup.deviceId) !== deviceId) return res.status(409).json({code:'BACKUP_DEVICE_MISMATCH',error:'This backup request was made for a different device.'});
    if (existingBackup && Date.now() - new Date(existingBackup.createdAt).getTime() > 60*60*1000) {
      await pool.query(`UPDATE device_backups SET status='EXPIRED'::"BackupStatus","updatedAt"=NOW() WHERE id=$1 AND "userId"=$2 AND status='QUEUED'::"BackupStatus"`,[backupId,req.auth.userId]);
      return res.status(410).json({code:'BACKUP_REQUEST_EXPIRED',error:'This backup request expired before the phone started it. Start a new backup.'});
    }
    reservation = await quota.reserve({userId:req.auth.userId,user:req.user,backupId,bytes:total});
    const uploadUrls = await Promise.all(normalized.map(async file => ({path:file.path,...await objectStorage.createUploadUrl({objectKey:file.objectKey,sizeBytes:file.encryptedSize,ciphertextHash:file.encryptedHash})})));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (existingBackup) {
        await client.query(`UPDATE device_backups SET status='RUNNING'::"BackupStatus",encrypted=TRUE,metadata=COALESCE(metadata,'{}'::jsonb)||$1::jsonb,"startedAt"=COALESCE("startedAt",NOW()),"updatedAt"=NOW() WHERE id=$2 AND "userId"=$3`,
          [JSON.stringify({clientWrappedKey:wrappedKey,reservationId:reservation.id,manifestIdempotencyKey:req.idempotencyKey,manifestVersion:2,encryptionFormat:STREAMING_FORMAT}),backupId,req.auth.userId]);
      } else {
        await client.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","startedAt","createdAt","updatedAt")
          VALUES($1,$2,$3,'INCREMENTAL'::"BackupType",'RUNNING'::"BackupStatus",TRUE,$4::jsonb,0,NOW(),NOW(),NOW())`,
          [backupId,req.auth.userId,deviceId,JSON.stringify({clientWrappedKey:wrappedKey,reservationId:reservation.id,idempotencyKey:req.idempotencyKey,manifestVersion:2,encryptionFormat:STREAMING_FORMAT})]);
      }
      for (const file of normalized) await client.query(`INSERT INTO backup_files(id,backup_id,user_id,relative_path,mime_type,size_bytes,plaintext_size_bytes,encrypted_size_bytes,plaintext_hash,ciphertext_hash,encryption_format,encryption_chunk_size,nonce_prefix_base64,object_key,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'UPLOADING')`,[file.id,backupId,req.auth.userId,file.path,file.mimeType,file.encryptedSize,file.plaintextSize,file.encryptedSize,file.plaintextHash,file.encryptedHash,file.format,file.chunkSize,file.noncePrefix,file.objectKey]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    res.status(201).json({backupId,reservationId:reservation.id,state:'uploading',uploadUrls});
  } catch (error) {
    if (reservation) await quota.release(reservation.id,req.auth.userId).catch(()=>{});
    errorResponse(res,error,'Unable to create the encrypted upload session.');
  }
});

router.post('/backups/:backupId/commit', requireFeature('backup:basic'), requireIdempotency, async (req, res) => {
  try {
    await quota.ensureBackupStorageSchema();
    const backup = (await pool.query('SELECT * FROM device_backups WHERE id=$1 AND "userId"=$2', [req.params.backupId,req.auth.userId])).rows[0];
    if (!backup) return res.status(404).json({error:'Backup not found'});
    if (backup.status === 'COMPLETED') return res.json({backupId:backup.id,state:'verified',integrityVerified:true,restoreTestPassed:false});
    const files = (await pool.query('SELECT * FROM backup_files WHERE backup_id=$1 AND user_id=$2 ORDER BY relative_path', [backup.id,req.auth.userId])).rows;
    if (!files.length) return res.status(409).json({error:'Backup manifest is empty.'});
    for (const file of files) {
      const verified = await objectStorage.verifyObject({objectKey:file.object_key,sizeBytes:file.encrypted_size_bytes||file.size_bytes,ciphertextHash:file.ciphertext_hash});
      if (!verified) {
        await pool.query(`UPDATE backup_files SET status='FAILED',updated_at=NOW() WHERE id=$1`,[file.id]);
        await quota.release(backup.metadata?.reservationId,req.auth.userId).catch(()=>{});
        return res.status(409).json({code:'UPLOAD_VERIFICATION_FAILED',error:`Encrypted object verification failed for ${file.relative_path}.`});
      }
    }
    const total = files.reduce((sum,file)=>sum+BigInt(file.encrypted_size_bytes||file.size_bytes),0n);
    const manifestHash = crypto.createHash('sha256').update(files.map(file=>`${file.relative_path}:${file.plaintext_hash}:${file.ciphertext_hash}:${file.encryption_format}:${file.encryption_chunk_size}:${file.nonce_prefix_base64}`).join('\n')).digest('hex');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`backup-quota:${req.auth.userId}`]);
      const reservation = (await client.query(`UPDATE storage_reservations SET status='COMMITTED',committed_at=NOW(),updated_at=NOW() WHERE id=$1 AND user_id=$2 AND backup_id=$3 AND status='ACTIVE' RETURNING id`,[backup.metadata?.reservationId,req.auth.userId,backup.id])).rows[0];
      if (!reservation) throw Object.assign(new Error('Active storage reservation was not found.'),{code:'RESERVATION_NOT_ACTIVE'});
      await client.query(`UPDATE backup_files SET status='VERIFIED',updated_at=NOW() WHERE backup_id=$1 AND user_id=$2`,[backup.id,req.auth.userId]);
      // a desktop-requested backup: its job and command finish with the committed upload
      const finishedJob = await client.query(`UPDATE backup_jobs SET status='COMPLETED'::"BackupStatus",progress=100,"completedAt"=NOW() WHERE "backupId"=$1 AND "userId"=$2 RETURNING "commandId"`,[backup.id,req.auth.userId]);
      for (const row of finishedJob.rows) if (row.commandId) await client.query(`UPDATE device_commands SET status='COMPLETED',"completedAt"=NOW() WHERE id=$1 AND "userId"=$2 AND status IN ('QUEUED','SENT','ACKNOWLEDGED','RUNNING')`,[row.commandId,req.auth.userId]);
      await client.query(`UPDATE device_backups SET status='COMPLETED'::"BackupStatus","sizeBytes"=$1,checksum=$2,"fileKey"=$3,"completedAt"=NOW(),metadata=COALESCE(metadata,'{}'::jsonb)||$4::jsonb,"updatedAt"=NOW() WHERE id=$5 AND "userId"=$6`,
        [total.toString(),manifestHash,`users/${req.auth.userId}/backups/${backup.id}/`,JSON.stringify({objectVerifiedAt:new Date().toISOString(),verification:'S3_HEAD_SIZE_AND_CIPHERTEXT_SHA256'}),backup.id,req.auth.userId]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    res.json({backupId:backup.id,state:'verified',integrityVerified:true,restoreTestPassed:false});
  } catch (error) { errorResponse(res,error,'Unable to verify and commit the backup.'); }
});

router.post('/backups/agent-status', (_req,res) => res.status(410).json({code:'UNSIGNED_BACKUP_STATUS_DISABLED',error:'Unsigned backup completion is disabled. Use encrypted upload commit or signed command-result endpoints.'}));

router.post('/backups/restore', requireFeature('backup:basic'), requireIdempotency, requireStepUp, async (req,res) => {
  const client = await pool.connect();
  try {
    await ensureCommandSchema();
    const backup = (await client.query(`SELECT * FROM device_backups WHERE id=$1 AND "userId"=$2 AND status='COMPLETED'`,[String(req.body?.backupId||''),req.auth.userId])).rows[0];
    if (!backup || !backup.metadata?.objectVerifiedAt) return res.status(409).json({code:'VERIFIED_BACKUP_REQUIRED',error:'Only object-verified backups can be restored.'});
    const target = (await client.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2 AND lower(COALESCE(trust_status,''))='verified'`,[String(req.body?.targetDeviceId||''),req.auth.userId])).rows[0];
    if (!target) return res.status(404).json({error:'Verified replacement device was not found.'});
    if (target.id === backup.deviceId) return res.status(409).json({code:'REPLACEMENT_DEVICE_REQUIRED',error:'Restore must target a different verified replacement device.'});
    const restoreJobId=crypto.randomUUID(),commandId=crypto.randomUUID(),nonce=crypto.randomUUID(),expiresAt=new Date(Date.now()+60*60*1000);
    const signed=signedCommand({commandId,deviceId:target.id,type:'RESTORE_BACKUP',nonce,expiresAt,parameters:{restoreJobId,backupId:backup.id},idempotencyKey:req.idempotencyKey});
    await client.query('BEGIN');
    await client.query(`INSERT INTO backup_restore_jobs(id,"userId","backupId","sourceDeviceId","targetDeviceId",status,progress,"createdAt") VALUES($1,$2,$3,$4,$5,'QUEUED'::"BackupStatus",0,NOW())`,[restoreJobId,req.auth.userId,backup.id,backup.deviceId,target.id]);
    await client.query(`INSERT INTO device_commands(id,"userId","deviceId",command,status,reason,payload,"issuedAt","expiresAt",nonce,server_signature,updated_at) VALUES($1,$2,$3,'RESTORE_BACKUP','QUEUED','Verified backup restore',$4::jsonb,NOW(),$5,$6,$7,NOW())`,[commandId,req.auth.userId,target.id,JSON.stringify(signed.payload),expiresAt,nonce,signed.signature]);
    await client.query('COMMIT');
    res.status(202).json({restoreJob:{id:restoreJobId,status:'QUEUED',backupId:backup.id,targetDeviceId:target.id},command:{id:commandId,status:'QUEUED'}});
  } catch(error) { await client.query('ROLLBACK'); errorResponse(res,error,'Unable to queue the verified restore.'); } finally { client.release(); }
});

router.get('/backups/restore-jobs/:jobId/files', async (req,res) => {
  try {
    const job=(await pool.query(`SELECT * FROM backup_restore_jobs WHERE id=$1 AND "userId"=$2`,[req.params.jobId,req.auth.userId])).rows[0];
    if(!job)return res.status(404).json({error:'Restore job not found'});
    const files=(await pool.query(`SELECT * FROM backup_files WHERE backup_id=$1 AND user_id=$2 AND status='VERIFIED' ORDER BY relative_path`,[job.backupId,req.auth.userId])).rows;
    const items=await Promise.all(files.map(async file=>({id:file.id,path:file.relative_path,mimeType:file.mime_type,plaintextSizeBytes:Number(file.plaintext_size_bytes||0),encryptedSizeBytes:Number(file.encrypted_size_bytes||file.size_bytes),plaintextHash:file.plaintext_hash,encryptedHash:file.ciphertext_hash,encryptionFormat:file.encryption_format,encryptionChunkSize:file.encryption_chunk_size,noncePrefixBase64:file.nonce_prefix_base64,...await objectStorage.createDownloadUrl(file.object_key)})));
    res.json({restoreJobId:job.id,items});
  } catch(error){errorResponse(res,error,'Unable to prepare restore downloads.');}
});

router.post('/backups/restore-jobs/:jobId/complete', requireIdempotency, async (req,res) => {
  try {
    const job=(await pool.query(`SELECT * FROM backup_restore_jobs WHERE id=$1 AND "userId"=$2`,[req.params.jobId,req.auth.userId])).rows[0];
    if(!job)return res.status(404).json({error:'Restore job not found'});
    const expected=(await pool.query(`SELECT id,plaintext_hash FROM backup_files WHERE backup_id=$1 AND user_id=$2 AND status='VERIFIED'`,[job.backupId,req.auth.userId])).rows;
    const results=Array.isArray(req.body?.items)?req.body.items:[];
    const valid=expected.length>0&&expected.every(file=>results.some(item=>String(item.id)===file.id&&HASH.test(String(item.restoredSha256||''))&&String(item.restoredSha256).toLowerCase()===file.plaintext_hash.toLowerCase()));
    await pool.query(`UPDATE backup_restore_jobs SET status=$1::"BackupStatus",progress=$2,"failureReason"=$3,"completedAt"=CASE WHEN $1='COMPLETED' THEN NOW() ELSE "completedAt" END WHERE id=$4 AND "userId"=$5`,[valid?'COMPLETED':'FAILED',valid?100:0,valid?null:'Restored plaintext integrity verification failed',job.id,req.auth.userId]);
    if(!valid)return res.status(409).json({code:'RESTORE_INTEGRITY_FAILED',error:'Every restored file must match its original plaintext SHA-256 hash.'});
    res.json({restoreJobId:job.id,status:'COMPLETED',integrityVerified:true});
  } catch(error){errorResponse(res,error,'Unable to verify restore completion.');}
});

router.delete('/backups/:backupId', requireFeature('backup:basic'), requireRecentAuthentication, async (req,res) => {
  const client=await pool.connect();
  try {
    await quota.ensureBackupStorageSchema();
    // Lock the row first so a legal hold cannot be released or applied between the check and the delete.
    await client.query('BEGIN');
    const backup=(await client.query('SELECT * FROM device_backups WHERE id=$1 AND "userId"=$2 FOR UPDATE',[req.params.backupId,req.auth.userId])).rows[0];
    if(!backup){await client.query('ROLLBACK');return res.status(404).json({error:'Backup not found'});}
    assertNotOnLegalHold(backup); // throws LegalHoldError BEFORE any object storage is touched
    const files=(await client.query('SELECT object_key FROM backup_files WHERE backup_id=$1 AND user_id=$2',[backup.id,req.auth.userId])).rows;
    if(files.length){
      for(const file of files)await objectStorage.deleteObject(file.object_key);
    }else if(backup.fileKey && !String(backup.fileKey).endsWith('/')){
      await objectStorage.deleteObject(backup.fileKey);
    }
    await client.query(`UPDATE storage_reservations SET status='RELEASED',released_at=NOW(),updated_at=NOW() WHERE backup_id=$1 AND user_id=$2 AND status='ACTIVE'`,[backup.id,req.auth.userId]);
    await client.query('DELETE FROM backup_files WHERE backup_id=$1 AND user_id=$2',[backup.id,req.auth.userId]);
    const removed=await client.query(`DELETE FROM device_backups WHERE id=$1 AND "userId"=$2 AND ${NOT_ON_HOLD_SQL}`,[backup.id,req.auth.userId]);
    if(removed.rowCount!==1){const heldError=new Error('Backup is under legal hold');heldError.code='LEGAL_HOLD';throw heldError;}
    await client.query(`INSERT INTO device_audit_logs(id,"userId","deviceId",action,severity,metadata,"createdAt") VALUES($1,$2,$3,'BACKUP_DELETED','WARNING',$4::jsonb,NOW())`,[crypto.randomUUID(),req.auth.userId,backup.deviceId,JSON.stringify({backupId:backup.id,objectDeletionConfirmed:true,sizeBytes:Number(backup.sizeBytes||0)})]);
    await client.query('COMMIT');
    res.json({id:backup.id,deleted:true,objectDeletionConfirmed:true});
  }catch(error){
    await client.query('ROLLBACK').catch(()=>undefined);
    if(error?.code==='LEGAL_HOLD'){
      await pool.query(`INSERT INTO device_audit_logs(id,"userId",action,severity,metadata,"createdAt") VALUES($1,$2,'BACKUP_DELETE_REFUSED_LEGAL_HOLD','WARNING',$3::jsonb,NOW())`,[crypto.randomUUID(),req.auth.userId,JSON.stringify({backupId:req.params.backupId})]).catch(()=>undefined);
      return legalHoldResponse(res);
    }
    errorResponse(res,error,'Backup was not deleted because object deletion could not be confirmed.');
  }finally{client.release();}
});

router.post('/recovery/cases/:caseId/emergency-backup', requireFeature('backup:basic'), requireIdempotency, requireStepUp, async (req,res) => {
  const client=await pool.connect();
  try {
    await ensureCommandSchema();
    const usage=await quota.getUsage(req.auth.userId,req.user);
    if(usage.entitlementStatus!=='ACTIVE'||usage.overQuota||usage.availableBytes<=0n)return res.status(402).json({code:'BACKUP_QUOTA_EXCEEDED',error:'Emergency backup requires available purchased cloud storage. Upgrade or delete older backups before retrying.'});
    const recoveryCase=(await client.query(`SELECT * FROM recovery_cases_v2 WHERE id=$1 AND "userId"=$2 AND status=ANY($3)`,[req.params.caseId,req.auth.userId,ACTIVE_CASE_STATUSES])).rows[0];
    if(!recoveryCase)return res.status(404).json({error:'Active recovery case was not found.'});
    const device=(await client.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2 AND lower(COALESCE(trust_status,''))='verified'`,[recoveryCase.deviceId,req.auth.userId])).rows[0];
    if(!device)return res.status(409).json({error:'The missing device is not a verified backup source.'});
    const backupId=crypto.randomUUID(),commandId=crypto.randomUUID(),nonce=crypto.randomUUID(),expiresAt=new Date(Date.now()+24*60*60*1000);
    const signed=signedCommand({commandId,deviceId:device.id,type:'EMERGENCY_BACKUP',nonce,expiresAt,parameters:{backupId,recoveryCaseId:recoveryCase.id,bestEffort:true},idempotencyKey:req.idempotencyKey});
    await client.query('BEGIN');
    await client.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","createdAt","updatedAt") VALUES($1,$2,$3,'RECOVERY'::"BackupType",'QUEUED'::"BackupStatus",TRUE,$4::jsonb,0,NOW(),NOW())`,[backupId,req.auth.userId,device.id,JSON.stringify({mode:'EMERGENCY',recoveryCaseId:recoveryCase.id,bestEffort:true})]);
    await client.query(`INSERT INTO device_commands(id,"userId","deviceId",command,status,reason,payload,"issuedAt","expiresAt",nonce,server_signature,updated_at) VALUES($1,$2,$3,'EMERGENCY_BACKUP','QUEUED','Emergency cloud capture requested',$4::jsonb,NOW(),$5,$6,$7,NOW())`,[commandId,req.auth.userId,device.id,JSON.stringify(signed.payload),expiresAt,nonce,signed.signature]);
    await client.query(`INSERT INTO recovery_events_v2(id,case_id,type,title,description,metadata) VALUES($1,$2,'COMMAND_QUEUED','Emergency cloud backup requested','Best-effort encrypted capture command queued for the missing device.',$3::jsonb)`,[crypto.randomUUID(),recoveryCase.id,JSON.stringify({backupId,commandId})]);
    await client.query('COMMIT');
    res.status(202).json({backupId,commandId,status:'QUEUED',bestEffort:true,message:'Emergency capture was queued. Completion depends on prior permission, connectivity, OS background limits, and available quota.'});
  }catch(error){await client.query('ROLLBACK');errorResponse(res,error,'Unable to queue emergency backup.');}finally{client.release();}
});

router.post('/backups', requireFeature('backup:basic'), requireIdempotency, async (req,res) => {
  const client=await pool.connect();
  try {
    if(req.body?.encrypted===false)return res.status(400).json({code:'ENCRYPTION_REQUIRED',error:'Cloud backups must be encrypted before upload.'});
    const usage=await quota.getUsage(req.auth.userId,req.user);
    if(usage.entitlementStatus!=='ACTIVE'||usage.overQuota||usage.availableBytes<=0n)return res.status(402).json({code:'BACKUP_QUOTA_EXCEEDED',error:'No paid backup capacity is currently available.'});
    await ensureCommandSchema();
    const device=(await client.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2 AND lower(COALESCE(trust_status,''))='verified'`,[String(req.body?.deviceId||''),req.auth.userId])).rows[0];
    if(!device)return res.status(404).json({error:'Verified source device was not found.'});
    const backupType=String(req.body?.backupType||'INCREMENTAL').toUpperCase();
    if(!['FULL','INCREMENTAL','EVIDENCE','RECOVERY'].includes(backupType))return res.status(400).json({error:'Invalid backup type.'});
    const cached=(await client.query(`SELECT * FROM device_backups WHERE "userId"=$1 AND metadata->>'idempotencyKey'=$2 ORDER BY "createdAt" DESC LIMIT 1`,[req.auth.userId,req.idempotencyKey])).rows[0];
    if(cached)return res.status(202).json({backup:{id:cached.id,status:cached.status,deviceId:cached.deviceId,backupType:cached.backupType},deduplicated:true});
    const backupId=crypto.randomUUID(),jobId=crypto.randomUUID(),commandId=crypto.randomUUID(),nonce=crypto.randomUUID(),expiresAt=new Date(Date.now()+60*60*1000);
    const categories=Array.isArray(req.body?.categories)?req.body.categories.map(String).slice(0,20):[];
    const retentionDays=Math.max(1,Math.min(3650,Number(req.body?.retentionDays||30)));
    const networkPolicy=String(req.body?.networkPolicy||'WIFI_PREFERRED').slice(0,40);
    const signed=signedCommand({commandId,deviceId:device.id,type:'BACKUP_NOW',nonce,expiresAt,parameters:{backupId,jobId,backupType,encrypted:true,categories,retentionDays,networkPolicy},idempotencyKey:req.idempotencyKey});
    await client.query('BEGIN');
    await client.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","createdAt","updatedAt") VALUES($1,$2,$3,$4::"BackupType",'QUEUED'::"BackupStatus",TRUE,$5::jsonb,0,NOW(),NOW())`,[backupId,req.auth.userId,device.id,backupType,JSON.stringify({idempotencyKey:req.idempotencyKey,reason:String(req.body?.reason||'User requested backup'),label:String(req.body?.label||`${backupType} Backup`).slice(0,150),categories,retentionDays,retentionUntil:new Date(Date.now()+retentionDays*86400000).toISOString(),networkPolicy,evidenceLock:backupType==='EVIDENCE'})]);
    await client.query(`INSERT INTO backup_jobs(id,"userId","deviceId","backupId","backupType",status,progress,"commandId","requestedBy","createdAt") VALUES($1,$2,$3,$4,$5::"BackupType",'QUEUED'::"BackupStatus",0,$6,'USER',NOW())`,[jobId,req.auth.userId,device.id,backupId,backupType,commandId]);
    await client.query(`INSERT INTO device_commands(id,"userId","deviceId",command,status,reason,payload,"issuedAt","expiresAt",nonce,server_signature,updated_at) VALUES($1,$2,$3,'BACKUP_NOW','QUEUED',$4,$5::jsonb,NOW(),$6,$7,$8,NOW())`,[commandId,req.auth.userId,device.id,String(req.body?.reason||'User requested backup'),JSON.stringify(signed.payload),expiresAt,nonce,signed.signature]);
    await client.query('COMMIT');
    void require('../services/push-fcm').wakeDevice(req.auth.userId, device.id, 'BACKUP'); // best effort: nudges a closed app to check in
    res.status(202).json({backup:{id:backupId,status:'QUEUED',deviceId:device.id,backupType},job:{id:jobId,status:'QUEUED'},command:{id:commandId,status:'QUEUED'}});
  }catch(error){await client.query('ROLLBACK');errorResponse(res,error);}finally{client.release();}
});

router.signedCommand = signedCommand;
router.ensureCommandSchema = ensureCommandSchema;
module.exports = router;
