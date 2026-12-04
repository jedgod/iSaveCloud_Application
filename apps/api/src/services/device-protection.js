'use strict';
/**
 * Device Protection evidence (IDPCS): what the server can honestly say about one device's protection, for the Protection Center.
 *
 * Nothing here is invented. A figure is shown only when there is evidence for it that is fresh enough; otherwise it is null and the screen says "Unverified".
 * The score follows the four-part model (settings 40 + security features 30 + user actions 20 + update status 10, total 100): it exists only when ALL four parts
 * are verified and fresh, and is then their sum. Update status has no source yet (no device reports an OS patch level), so today the score is null.
 *
 * It does not duplicate any recovery command route. Locate, Lock, Lost Mode, Backup and Play Alarm still go through POST /devices/:id/commands (one authorization
 * policy), Rename and Remove through the device routes, scans through /devices/:id/security-scan. This module only reports what each of them can do right now.
 */
const protectionSettings = require('./protection-settings');

const DAY = 24 * 3600 * 1000;
const ONLINE_WINDOW = 15 * 60 * 1000;
const WEIGHTS = Object.freeze({deviceSettings: 40, securityFeatures: 30, userActions: 20, updateStatus: 10});

class ProtectionError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

/** The total, or null when any part is missing, unverified, stale or out of range. 40+30+18+8 = 96. */
function score(controls) {
  let total = 0;
  for (const [key, max] of Object.entries(WEIGHTS)) {
    const part = controls?.[key];
    if (!part || part.verified !== true || part.fresh !== true || !Number.isFinite(part.points) || part.points < 0 || part.points > max) return null;
    total += part.points;
  }
  return total;
}

const fresh = (value, now = Date.now(), window = DAY) => {
  const at = new Date(value || 0).getTime();
  return Number.isFinite(at) && at <= now && now - at < window;
};

async function loadOwned(db, deviceId, userId) {
  const row = (await db.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, String(userId)])).rows[0];
  if (!row) throw new ProtectionError(404, 'NOT_FOUND', 'Device not found');
  return row;
}
async function optional(promise, fallback) {
  try { return await promise; } catch (error) { if (['42P01', '3F000', '42703'].includes(error.code)) return fallback; throw error; }
}

async function trustOf(db, deviceId) {
  return optional(db.query('SELECT state, risk_score, attested_at, last_verified_at FROM r7.device_trust WHERE device_id = $1', [deviceId]).then((r) => r.rows[0] || null), null);
}

/** What each action can do for this device right now, and why not. The screen disables the unsupported ones and shows the reason. */
function capabilitiesFor({platform, trustVerified, openDispute, managed = false, wipeEnabled = false}) {
  const needsEnrolment = 'Enrol this device first (Enrollment in Recovery).';
  const can = (ok, reason) => ({supported: Boolean(ok), reason: ok ? null : reason});
  const dispute = openDispute ? 'An ownership dispute is open for this device.' : null;
  return {
    details: can(true), rename: can(true), diagnostics: can(true), trustStatus: can(true), activityLog: can(true), refreshStatus: can(true),
    securityScan: can(true),
    locate: can(trustVerified && !dispute, dispute || needsEnrolment),
    lock: can(trustVerified && !dispute && ['android', 'ios', 'ipados'].includes(platform), dispute || (trustVerified && !['android', 'ios', 'ipados'].includes(platform) ? 'Remote lock is supported only through Android Enterprise or supervised Apple MDM.' : needsEnrolment)),
    lostMode: can(trustVerified && !dispute && ['android', 'ios'].includes(platform), dispute || (trustVerified ? 'Lost Mode is available for phones and tablets only.' : needsEnrolment)),
    playAlarm: can(false, 'Alarm delivery has not been certified for this release.'),
    backupNow: can(trustVerified && !dispute, dispute || needsEnrolment),
    ownershipPhotos: can(true), ownershipProof: can(true), exportReport: can(true), sharing: can(true), transfer: can(!dispute, dispute),
    remoteWipe: can(managed && wipeEnabled && !dispute, dispute || (!managed ? 'Remote wipe needs a device verified as managed (Android Device Owner or Apple supervised MDM), which this device is not.' : 'Remote wipe is disabled until it is certified.')),
    preventWipe: can(managed && !dispute, dispute || 'Prevent Wipe needs a device verified as managed (Android Device Owner or Apple supervised MDM), which this device is not.'),
    removeDevice: can(true),
    updateOs: can(true),
  };
}

/** True only when a server-verified managed enrollment (Android Device Owner or Apple supervised MDM) exists for the device. Nothing here can create one yet. */
async function managedEnrollment(db, deviceId, userId) {
  if (userId) await require('../patps-engines/arpe-management').reconcileEnrollment(db, userId, deviceId).catch(() => null);
  return optional(db.query(`SELECT 1 FROM patps_management_enrollments WHERE device_id = $1 AND status = 'VERIFIED' LIMIT 1`, [deviceId]).then((r) => r.rowCount > 0), false);
}
const wipeEnabled = () => process.env.PATPS_REMOTE_WIPE_ENABLED === 'true';

async function openDispute(db, deviceId) {
  return optional(db.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId" = $1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]).then((r) => r.rowCount > 0), false);
}

async function capabilities(db, {userId, deviceId}) {
  const device = await loadOwned(db, deviceId, userId);
  const trust = await trustOf(db, deviceId);
  const platform = protectionSettings.platformOf(device);
  const trustVerified = Boolean(trust && trust.state === 'verified' && fresh(trust.last_verified_at || trust.attested_at));
  return {deviceId, platform, enrolled: trustVerified, actions: capabilitiesFor({platform, trustVerified, openDispute: await openDispute(db, deviceId), managed: await managedEnrollment(db, deviceId, userId), wipeEnabled: wipeEnabled()})};
}

async function lastScan(db, deviceId) {
  const row = (await db.query(
    `SELECT id, status, "issuedAt", "completedAt", "failedAt", result FROM device_commands WHERE "deviceId" = $1 AND command = 'SECURITY_SCAN' ORDER BY "issuedAt" DESC LIMIT 1`, [deviceId])).rows[0];
  if (!row) return {state: 'no_scan_data', lastScanAt: null, detected: null};
  const done = row.completedAt || /COMPLET/i.test(row.status);
  if (!done) return {state: row.failedAt || /FAIL/i.test(row.status) ? 'scan_failed' : 'scan_in_progress', lastScanAt: null, detected: null, scanId: row.id};
  const found = row.result?.evidence?.threatsFound;
  const at = new Date(row.completedAt || row.issuedAt).toISOString();
  if (!Number.isInteger(found)) return {state: 'unknown', lastScanAt: at, detected: null, scanId: row.id};
  return {state: found > 0 ? 'threats_detected' : 'no_threats_detected', lastScanAt: at, detected: found, scanId: row.id};
}

async function controlsFor(db, {device, userId, trust, trustVerified, settingsRow, platform}) {
  const settings = settingsRow ? {...protectionSettings.DEFAULTS, ...settingsRow.settings} : null;
  // 1) device settings (40): what the enrolled agent confirmed it applied, for the current version
  const report = settingsRow?.agent_report;
  const reportFresh = Boolean(report && Number(report.version) === settingsRow.version && fresh(settingsRow.agent_reported_at));
  const wanted = settings ? protectionSettings.AGENT_KEYS.filter((key) => settings[key] && protectionSettings.TOGGLES[key].platforms.includes(platform)) : [];
  const active = wanted.filter((key) => report?.applied?.[key] === 'active');
  const deviceSettings = {verified: reportFresh && wanted.length > 0, fresh: reportFresh, max: WEIGHTS.deviceSettings,
    points: wanted.length ? Math.round((WEIGHTS.deviceSettings * active.length) / wanted.length) : 0,
    evidence: reportFresh ? `${active.length} of ${wanted.length} switched-on protections confirmed by the device` : 'The device has not confirmed its settings recently'};

  // 2) security features (30): key-backed attestation, low risk, and a confirmed lock capability
  const lowRisk = Boolean(trust && trust.risk_score < 40);
  const lockActive = report?.applied?.remoteLock === 'active' && reportFresh;
  const securityFeatures = {verified: trustVerified, fresh: trustVerified, max: WEIGHTS.securityFeatures,
    points: trustVerified ? 15 + (lowRisk ? 10 : 0) + (lockActive ? 5 : 0) : 0,
    evidence: trustVerified ? 'Hardware-key attestation is current' : 'Not enrolled, or the attestation is out of date'};

  // 3) user actions (20): things the account itself has done; read from the database now, so always fresh
  const mfa = await optional(db.query('SELECT enabled FROM user_mfa_settings WHERE user_id = $1', [String(userId)]).then((r) => r.rows[0]?.enabled === true), false);
  const contacts = await optional(db.query(`SELECT 1 FROM family_contacts WHERE user_id = $1 AND status = 'active' LIMIT 1`, [String(userId)]).then((r) => r.rowCount > 0), false);
  const backup = await optional(db.query(`SELECT 1 FROM device_backups WHERE "deviceId" = $1 AND "createdAt" > now() - interval '30 days' LIMIT 1`, [device.id]).then((r) => r.rowCount > 0), false);
  const userActions = {verified: true, fresh: true, max: WEIGHTS.userActions, points: (mfa ? 10 : 0) + (contacts ? 5 : 0) + (backup ? 5 : 0),
    evidence: `Two-step verification ${mfa ? 'on' : 'off'}, trusted contact ${contacts ? 'added' : 'missing'}, backup in the last 30 days ${backup ? 'yes' : 'no'}`};

  // 4) update status (10): no device reports an OS patch level yet
  const updateStatus = {verified: false, fresh: false, max: WEIGHTS.updateStatus, points: 0, evidence: 'No device reports its update status yet'};
  return {deviceSettings, securityFeatures, userActions, updateStatus};
}

/** Everything the Eye sheet and the Protection Center cards need, from evidence only. */
async function snapshot(db, {userId, deviceId}) {
  const device = await loadOwned(db, deviceId, userId);
  const [trust, settingsRow, scan, dispute] = await Promise.all([
    trustOf(db, deviceId),
    optional(db.query('SELECT * FROM device_protection_settings WHERE device_id = $1', [deviceId]).then((r) => r.rows[0] || null), null),
    lastScan(db, deviceId),
    openDispute(db, deviceId),
  ]);
  const platform = protectionSettings.platformOf(device);
  const trustVerified = Boolean(trust && trust.state === 'verified' && fresh(trust.last_verified_at || trust.attested_at));
  const controls = await controlsFor(db, {device, userId, trust, trustVerified, settingsRow, platform});
  const seenAt = device.lastSyncAt ? new Date(device.lastSyncAt).toISOString() : null;
  const online = Boolean(seenAt && Date.now() - new Date(seenAt).getTime() < ONLINE_WINDOW);
  const total = score(controls);
  return {
    deviceId, platform, online, lastSeenAt: seenAt,
    // "protected" is never claimed for a device we cannot currently verify
    protectionStatus: !trustVerified ? 'unverified' : !online ? 'last_verified_offline' : 'verified',
    lastVerifiedAt: trust ? new Date(trust.last_verified_at || trust.attested_at || 0).toISOString() : null,
    trust: trust ? {state: trust.state, riskScore: trust.risk_score, attestedAt: trust.attested_at, lastVerifiedAt: trust.last_verified_at, verified: trustVerified} : null,
    controls, securityScore: total, scoreStatus: total === null ? 'unverified' : 'verified',
    threats: scan,
    openDispute: dispute,
    capabilities: capabilitiesFor({platform, trustVerified, openDispute: dispute, managed: await managedEnrollment(db, deviceId, userId), wipeEnabled: wipeEnabled()}),
  };
}

/** Device-scoped security events only; ordinary preference changes are not security events and are left to Activity & Audit. */
const PREFERENCE = /preference|appearance|language|theme|display settings|profile updated|settings updated/i;
const isSecurityEvent = (row) => !PREFERENCE.test(`${row.action} ${row.title || ''}`);

async function events(db, {userId, deviceId, limit = 50}) {
  await loadOwned(db, deviceId, userId);
  const rows = (await db.query(`SELECT id, action, severity, metadata, "createdAt" FROM device_audit_logs WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "createdAt" DESC LIMIT $3`, [deviceId, String(userId), Math.min(Math.max(Number(limit) || 50, 1), 100)])).rows;
  return rows.filter(isSecurityEvent).map((row) => ({id: row.id, action: row.action, severity: row.severity, at: new Date(row.createdAt).toISOString(), detail: row.metadata?.changed ? {changed: row.metadata.changed} : null}));
}

/** A device-specific report. Only things the owner may see: no keys, no tokens, identifiers masked by the device route and left out here. */
async function report(db, {userId, deviceId}) {
  const device = await loadOwned(db, deviceId, userId);
  const snap = await snapshot(db, {userId, deviceId});
  const settings = await protectionSettings.get(db, {userId, deviceId}).catch(() => null);
  return {
    generatedAt: new Date().toISOString(),
    notice: 'Generated from stored evidence. Items marked unverified were not confirmed by the device. This is not an antivirus result.',
    device: {id: device.id, name: device.name, type: device.type, model: device.model || null, brand: device.brand || null, os: [device.os_family, device.os_version].filter(Boolean).join(' ') || null, secureDeviceId: `ISC-${String(device.id).replace(/-/g, '').slice(-8).toUpperCase()}`},
    status: {online: snap.online, lastSeenAt: snap.lastSeenAt, protectionStatus: snap.protectionStatus, lastVerifiedAt: snap.lastVerifiedAt},
    securityScore: snap.securityScore, scoreStatus: snap.scoreStatus,
    controls: Object.fromEntries(Object.entries(snap.controls).map(([key, value]) => [key, {points: value.verified ? value.points : null, max: value.max, verified: value.verified, evidence: value.evidence}])),
    threats: snap.threats,
    protectionSettings: settings ? {version: settings.version, settings: settings.settings, statuses: settings.statuses} : null,
    recentSecurityEvents: await events(db, {userId, deviceId, limit: 25}),
  };
}

module.exports = {ProtectionError, WEIGHTS, score, fresh, capabilitiesFor, capabilities, snapshot, events, report, isSecurityEvent};
