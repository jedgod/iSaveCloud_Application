'use strict';
/**
 * Device Protection Settings. The owner's choices for one device are stored in PostgreSQL (table device_protection_settings, one row per device, optimistic
 * "version"). The enrolled device agent fetches them over the R6-signed agent route and reports back what it really applied; the owner screen shows, for every
 * switch that is on, one of four honest states:
 *
 *   enabled          saved, and enforced by the server itself or waiting for the device to be enrolled
 *   pending_sync     saved for an enrolled device that has not yet confirmed this version
 *   unsupported      this kind of device (or the agent) cannot do it, so it is never shown as protecting anything
 *   verified_active  the enrolled agent confirmed it applied this exact version
 */
const crypto = require('crypto');

class SettingsError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

// key -> group, who enforces it ('agent' = the device, 'server' = this API) and the platforms that can do it at all
const TOGGLES = {
  monitoring:                 {group: 'realtime', by: 'agent',  platforms: ['android', 'ios', 'desktop', 'unknown']},
  autoScans:                  {group: 'realtime', by: 'agent',  platforms: ['android', 'ios', 'desktop', 'unknown']},
  riskDetection:              {group: 'realtime', by: 'agent',  platforms: ['android', 'ios', 'desktop', 'unknown']},
  rootDetection:              {group: 'realtime', by: 'agent',  platforms: ['android', 'ios']},
  simAlerts:                  {group: 'antitheft', by: 'agent', platforms: ['android']}, // iOS gives apps no SIM-change signal
  unauthorizedAccessAlerts:   {group: 'antitheft', by: 'agent', platforms: ['android', 'ios', 'desktop', 'unknown']},
  offlineAlerts:              {group: 'antitheft', by: 'server', platforms: ['android', 'ios', 'desktop', 'unknown']},
  locationMonitoring:         {group: 'antitheft', by: 'agent', platforms: ['android', 'ios']},
  remoteLock:                 {group: 'recovery', by: 'agent',  platforms: ['android', 'ios', 'desktop', 'unknown']},
  remoteWipe:                 {group: 'recovery', by: 'agent',  platforms: []}, // needs managed-device (MDM) enrolment, which this product does not have
  lostMode:                   {group: 'recovery', by: 'agent',  platforms: ['android', 'ios']},
  recoveryNotifications:      {group: 'recovery', by: 'server', platforms: ['android', 'ios', 'desktop', 'unknown']},
  autoBackups:                {group: 'backup',   by: 'agent',  platforms: ['android', 'ios', 'desktop', 'unknown']},
  eventLogging:               {group: 'backup',   by: 'server', platforms: ['android', 'ios', 'desktop', 'unknown']},
  locationHistory:            {group: 'backup',   by: 'server', platforms: ['android', 'ios', 'desktop', 'unknown']},
};
const TOGGLE_KEYS = Object.keys(TOGGLES);
const AGENT_KEYS = TOGGLE_KEYS.filter((key) => TOGGLES[key].by === 'agent');

const CHOICES = {
  scanType: ['quick', 'full', 'custom'],
  autoScanFrequency: ['daily', 'weekly', 'monthly'],
  offlineThresholdMinutes: [15, 30, 60, 1440],
  alertSeverity: ['all', 'medium', 'critical'],
  backupFrequency: ['daily', 'weekly', 'manual'],
  locationIntervalMinutes: [15, 30, 60],
};
const CHANNELS = ['push', 'email']; // SMS is offered only where a provider is configured; none is, so it is refused rather than silently ignored
const SENSITIVE = new Set(['remoteLock', 'remoteWipe', 'lostMode', 'recoveryNotifications', 'trustedNetworks', 'locationConsent']);

const DEFAULTS = Object.freeze({
  ...Object.fromEntries(TOGGLE_KEYS.map((key) => [key, false])),
  monitoring: true, offlineAlerts: true, eventLogging: true, // the supported protection defaults
  scanType: 'quick', autoScanFrequency: 'weekly', offlineThresholdMinutes: 60, alertSeverity: 'medium',
  notificationChannels: ['push', 'email'], backupFrequency: 'weekly', locationIntervalMinutes: 30, locationConsent: false, trustedNetworks: [],
});

function platformOf(device) {
  const guess = (text) => {
    if (/ios|iphone|ipad|ipados/.test(text)) return 'ios';
    if (/android|galaxy|pixel|samsung/.test(text)) return 'android';
    if (/windows|macos|mac os|linux|laptop|desktop|computer/.test(text)) return 'desktop';
    return null;
  };
  // the operating system the device reported is the strongest evidence; type, model and brand are only used when it says nothing
  return guess(String(device?.os_family || '').toLowerCase()) || guess(`${device?.type || ''} ${device?.model || ''} ${device?.brand || ''}`.toLowerCase()) || 'unknown';
}

/** Validates a complete settings object. Unknown keys, wrong types and values outside the offered options are refused, never ignored. */
function validate(input) {
  const out = {};
  const bad = (field, why) => { throw new SettingsError(400, 'INVALID_SETTING', `${field}: ${why}`); };
  for (const key of TOGGLE_KEYS) { if (typeof input[key] !== 'boolean') bad(key, 'must be true or false'); out[key] = input[key]; }
  for (const [key, allowed] of Object.entries(CHOICES)) {
    if (key === 'locationIntervalMinutes') { if (!allowed.includes(input[key])) bad(key, `must be one of ${allowed.join(', ')}`); }
    else if (!allowed.includes(input[key])) bad(key, `must be one of ${allowed.join(', ')}`);
    out[key] = input[key];
  }
  if (!Array.isArray(input.notificationChannels) || input.notificationChannels.length > 4) bad('notificationChannels', 'must be a short list');
  for (const channel of input.notificationChannels) {
    if (channel === 'sms') throw new SettingsError(400, 'CHANNEL_UNAVAILABLE', 'SMS alerts are not available yet.');
    if (!CHANNELS.includes(channel)) bad('notificationChannels', `unknown channel ${String(channel).slice(0, 20)}`);
  }
  out.notificationChannels = [...new Set(input.notificationChannels)];
  if (!out.notificationChannels.length) bad('notificationChannels', 'choose at least one');
  if (typeof input.locationConsent !== 'boolean') bad('locationConsent', 'must be true or false');
  out.locationConsent = input.locationConsent;
  if ((out.locationMonitoring || out.locationHistory) && !out.locationConsent) throw new SettingsError(400, 'CONSENT_REQUIRED', 'Location features need your consent first.');
  if (!Array.isArray(input.trustedNetworks) || input.trustedNetworks.length > 20) bad('trustedNetworks', 'at most 20 networks');
  const networks = [];
  for (const raw of input.trustedNetworks) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) bad('trustedNetworks', 'each name must be 1-64 printable characters');
    if (!networks.includes(name)) networks.push(name);
  }
  out.trustedNetworks = networks;
  return out;
}

/** Merges a partial change over the current settings. Fields the screen does not know about are an error. */
function merge(current, change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw new SettingsError(400, 'INVALID_SETTING', 'settings must be an object');
  const known = new Set(Object.keys(DEFAULTS));
  for (const key of Object.keys(change)) if (!known.has(key)) throw new SettingsError(400, 'UNKNOWN_SETTING', `Unknown setting: ${key.slice(0, 40)}`);
  return validate({...current, ...change});
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changedKeys = (before, after) => Object.keys(DEFAULTS).filter((key) => !same(before[key], after[key]));
const touchesSensitive = (keys) => keys.some((key) => SENSITIVE.has(key));

/** The four states for every switch (or 'off'). `enrolled` = the device has a fresh, verified R7 trust record. */
function statusesFor({settings, platform, enrolled, version, report}) {
  const out = {};
  const confirmed = report && Number(report.version) === version ? report.applied || {} : {};
  for (const key of TOGGLE_KEYS) {
    const rule = TOGGLES[key];
    if (!settings[key]) { out[key] = 'off'; continue; }
    if (!rule.platforms.includes(platform)) { out[key] = 'unsupported'; continue; }
    if (rule.by === 'server') { out[key] = 'enabled'; continue; }
    if (confirmed[key] === 'unsupported') { out[key] = 'unsupported'; continue; }
    if (confirmed[key] === 'active') { out[key] = 'verified_active'; continue; }
    out[key] = enrolled ? 'pending_sync' : 'enabled';
  }
  return out;
}

async function loadDevice(db, deviceId, userId) {
  const row = (await db.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId])).rows[0];
  return row || null;
}
async function isEnrolled(db, deviceId) {
  try {
    const trust = (await db.query('SELECT state, last_verified_at, attested_at FROM r7.device_trust WHERE device_id = $1', [deviceId])).rows[0];
    const at = new Date(trust?.last_verified_at || trust?.attested_at || 0).getTime();
    return Boolean(trust && trust.state === 'verified' && Number.isFinite(at) && Date.now() - at < 24 * 3600 * 1000);
  } catch (error) { if (error.code === '42P01' || error.code === '3F000') return false; throw error; }
}

function view(device, row, enrolled) {
  const settings = row ? {...DEFAULTS, ...row.settings} : {...DEFAULTS};
  const version = row ? row.version : 0;
  const platform = platformOf(device);
  return {
    deviceId: device.id, version, saved: Boolean(row), settings, defaults: DEFAULTS, platform, enrolled,
    statuses: statusesFor({settings, platform, enrolled, version, report: row?.agent_report}),
    support: Object.fromEntries(TOGGLE_KEYS.map((key) => [key, TOGGLES[key].platforms.includes(platform)])),
    agentReportedAt: row?.agent_reported_at ? new Date(row.agent_reported_at).toISOString() : null,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    options: {...CHOICES, notificationChannels: CHANNELS},
  };
}

async function get(db, {userId, deviceId}) {
  const device = await loadDevice(db, deviceId, userId);
  if (!device) throw new SettingsError(404, 'NOT_FOUND', 'Device not found');
  const row = (await db.query('SELECT * FROM device_protection_settings WHERE device_id = $1', [deviceId])).rows[0];
  return view(device, row, await isEnrolled(db, deviceId));
}

async function audit(client, {userId, deviceId, action, metadata}) {
  await client.query(
    `INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata) VALUES ($1,$2,$3,NULL,$4,'INFO',$5::jsonb)`,
    [crypto.randomUUID(), String(userId), deviceId, action, JSON.stringify(metadata)]);
}

/** Saves a change if `expectedVersion` is still current. Returns {view, changed}. `authorize(changedKeys)` runs inside, before anything is written. */
async function save(pool, {userId, deviceId, change, expectedVersion, authorize = async () => {}, restore = false}) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw new SettingsError(400, 'VERSION_REQUIRED', 'expectedVersion is required');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, deviceId, userId);
    if (!device) { await client.query('ROLLBACK'); throw new SettingsError(404, 'NOT_FOUND', 'Device not found'); }
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`protection-settings:${deviceId}`]);
    const row = (await client.query('SELECT * FROM device_protection_settings WHERE device_id = $1 FOR UPDATE', [deviceId])).rows[0];
    const currentVersion = row ? row.version : 0;
    if (expectedVersion !== currentVersion) throw new SettingsError(409, 'VERSION_CONFLICT', 'These settings changed somewhere else. Reload and try again.');
    const before = row ? {...DEFAULTS, ...row.settings} : {...DEFAULTS};
    const after = restore ? validate({...DEFAULTS}) : merge(before, change);
    const keys = changedKeys(before, after);
    await authorize(keys);
    if (!keys.length && row) { await client.query('ROLLBACK'); return {view: view(device, row, await isEnrolled(client, deviceId)), changed: []}; }
    const version = currentVersion + 1;
    const saved = (await client.query(
      `INSERT INTO device_protection_settings (device_id, user_id, settings, version, updated_by, updated_at)
       VALUES ($1,$2,$3::jsonb,$4,$2,now())
       ON CONFLICT (device_id) DO UPDATE SET settings = EXCLUDED.settings, version = EXCLUDED.version, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [deviceId, String(userId), JSON.stringify(after), version])).rows[0];
    await audit(client, {userId, deviceId, action: restore ? 'DEVICE_PROTECTION_SETTINGS_RESTORED' : 'DEVICE_PROTECTION_SETTINGS_UPDATED', metadata: {version, changed: keys}});
    await client.query('COMMIT');
    return {view: view(device, saved, await isEnrolled(pool, deviceId)), changed: keys};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

/** What the enrolled agent should apply: only the switches the device itself enforces, plus the version it must echo back. */
async function forAgent(db, {deviceId}) {
  const row = (await db.query('SELECT * FROM device_protection_settings WHERE device_id = $1', [deviceId])).rows[0];
  const settings = row ? {...DEFAULTS, ...row.settings} : {...DEFAULTS};
  const out = {};
  for (const key of AGENT_KEYS) out[key] = settings[key];
  return {
    version: row ? row.version : 0,
    settings: {...out, scanType: settings.scanType, autoScanFrequency: settings.autoScanFrequency, backupFrequency: settings.backupFrequency,
      locationIntervalMinutes: settings.locationIntervalMinutes, locationConsent: settings.locationConsent, trustedNetworks: settings.trustedNetworks},
  };
}

/** The agent says what it applied for `version`. Only that exact version can confirm anything, and only known switches with known states. */
async function recordAgentReport(db, {deviceId, version, applied}) {
  if (!Number.isInteger(version) || version < 0) throw new SettingsError(400, 'BAD_VERSION', 'version is required');
  if (!applied || typeof applied !== 'object' || Array.isArray(applied)) throw new SettingsError(400, 'BAD_REPORT', 'applied must be an object');
  const clean = {};
  for (const [key, state] of Object.entries(applied)) {
    if (!AGENT_KEYS.includes(key)) throw new SettingsError(400, 'BAD_REPORT', `Unknown setting: ${key.slice(0, 40)}`);
    if (!['active', 'unsupported', 'failed'].includes(state)) throw new SettingsError(400, 'BAD_REPORT', `Unknown state for ${key}`);
    clean[key] = state;
  }
  const result = await db.query(
    `UPDATE device_protection_settings SET agent_report = $2::jsonb, agent_reported_at = now() WHERE device_id = $1 AND version = $3 RETURNING version`,
    [deviceId, JSON.stringify({version, applied: clean}), version]);
  if (!result.rowCount) throw new SettingsError(409, 'STALE_VERSION', 'That is not the current settings version. Fetch them again.');
  return {accepted: true, version};
}

module.exports = {SettingsError, TOGGLES, TOGGLE_KEYS, AGENT_KEYS, CHOICES, DEFAULTS, SENSITIVE, platformOf, validate, merge, changedKeys, touchesSensitive, statusesFor, get, save, forAgent, recordAgentReport};
