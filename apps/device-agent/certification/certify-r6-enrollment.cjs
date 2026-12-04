#!/usr/bin/env node
'use strict';
/**
 * R6 physical-device enrollment certification: read-only checks around the manual enrollment steps. It never installs, enrolls, locks or changes
 * anything on the phone or in the database. Run it against a TEST server only.
 *
 *   node certify-r6-enrollment.cjs preflight --serial <adb serial> --apk <path> [--package com.isavecloud.agent] --i-confirm-device-consent --i-confirm-test-server
 *   node certify-r6-enrollment.cjs verify-enrollment --device-id <id> [--since-minutes 30] --i-confirm-test-server
 *   node certify-r6-enrollment.cjs verify-revocation --device-id <id> --i-confirm-test-server
 *
 * Environment: CERT_DB_URL (test database), ANDROID_HOME (adb, apksigner), AGENT_AUTH_CODE (optional; used only to compare a hash, never printed).
 * Evidence goes to ./evidence/ (git-ignored) with codes, tokens and PEM blocks removed.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');
const { parseDigests, sameSet, sanitize, check } = require('./lib.cjs');

const api = path.resolve(__dirname, '../../api');
const requireApi = createRequire(path.join(api, 'package.json'));
const { hash } = requireApi('./src/r6/crypto.cjs');
const { Pool } = requireApi('pg');

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(`--${name}`);
const option = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : fallback; };
const fail = (message) => { console.error(message); process.exit(2); };

const androidHome = process.env.ANDROID_HOME || fail('ANDROID_HOME is not set');
const win = process.platform === 'win32';
const adb = path.join(androidHome, 'platform-tools', win ? 'adb.exe' : 'adb');
function apksigner() {
  const versions = fs.readdirSync(path.join(androidHome, 'build-tools')).sort().reverse();
  for (const v of versions) { const p = path.join(androidHome, 'build-tools', v, win ? 'apksigner.bat' : 'apksigner'); if (fs.existsSync(p)) return p; }
  fail('apksigner not found in the Android SDK build-tools');
}
const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', shell: win && file.endsWith('.bat') }).trim();

async function database() {
  if (!flag('i-confirm-test-server')) fail('Pass --i-confirm-test-server: this harness must only be pointed at a test server.');
  const url = process.env.CERT_DB_URL || fail('CERT_DB_URL is not set');
  const parsed = new URL(url);
  if (/prod/i.test(parsed.pathname + parsed.hostname)) fail(`Refusing: database ${parsed.hostname}${parsed.pathname} looks like production.`);
  console.log(`Test database: ${parsed.hostname}${parsed.pathname}`);
  return new Pool({ connectionString: url, max: 1 });
}

const results = [];
const record = (name, ok, detail) => { results.push(check(name, ok, detail)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` — ${detail}` : ''}`); };

async function preflight() {
  if (!flag('i-confirm-device-consent')) fail('Pass --i-confirm-device-consent only if you have physical access to the device and its owner has agreed to this test.');
  const serial = option('serial') || fail('--serial is required');
  const apk = option('apk') || fail('--apk is required');
  const pkg = option('package', 'com.isavecloud.agent');
  const shell = (...a) => run(adb, ['-s', serial, 'shell', ...a]);
  const attached = run(adb, ['devices']).split(/\r?\n/).slice(1).some((l) => l.startsWith(`${serial}\t`) && l.trim().endsWith('device'));
  record('device is attached and authorized', attached, serial);
  if (!attached) return;
  const model = shell('getprop', 'ro.product.model');
  const emulator = shell('getprop', 'ro.kernel.qemu') === '1' || serial.startsWith('emulator-');
  record('target device identified', true, `${model}, Android ${shell('getprop', 'ro.build.version.release')}, SDK ${shell('getprop', 'ro.build.version.sdk')}, ${emulator ? 'emulator' : 'PHYSICAL'}`);

  const installedPaths = shell('pm', 'path', pkg).split(/\r?\n/).filter(Boolean).map((l) => l.replace(/^package:/, '').trim());
  record(`package ${pkg} is installed`, installedPaths.length > 0, installedPaths.length ? 'yes' : 'not installed');
  if (!installedPaths.length) return;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'r6-cert-'));
  const pulled = path.join(tmp, 'installed-base.apk');
  run(adb, ['-s', serial, 'pull', installedPaths.find((p) => /base\.apk$/.test(p)) || installedPaths[0], pulled]);
  const signer = apksigner();
  const installedDigests = parseDigests(run(signer, ['verify', '--print-certs', pulled]));
  const localDigests = parseDigests(run(signer, ['verify', '--print-certs', apk]));
  record('installed APK is signed', installedDigests.length > 0, `${installedDigests.length} signer(s)`);
  record('installed APK has the same signing certificate as the APK you built', sameSet(installedDigests, localDigests), installedDigests.join(','));

  const db = await database();
  try {
    const app = (await db.query(`SELECT id, cert_digests, status FROM r6_agent_applications WHERE platform='android' AND package_name=$1`, [pkg])).rows[0];
    record('package is registered on the test server', Boolean(app), pkg);
    if (app) {
      record('registration is active', app.status === 'active', app.status);
      record('registered signing digests equal the installed APK\'s signing digests', sameSet(app.cert_digests, installedDigests), `registered=${app.cert_digests.join(',')} installed=${installedDigests.join(',')}`);
    }
    const rootsText = process.env.R6_ANDROID_ROOTS_PEM || (process.env.R6_ANDROID_ROOTS_FILE && fs.existsSync(process.env.R6_ANDROID_ROOTS_FILE) ? fs.readFileSync(process.env.R6_ANDROID_ROOTS_FILE, 'utf8') : '');
    const rootCount = (rootsText.match(/-----BEGIN CERTIFICATE-----/g) || []).length;
    record('attestation root certificates are readable here (the SERVER process must be given the same roots)', rootCount > 0, `${rootCount} certificate(s)`);
  } finally { await db.end(); }
}

async function verifyEnrollment() {
  const deviceId = option('device-id') || fail('--device-id is required');
  const minutes = Number(option('since-minutes', '30'));
  const db = await database();
  try {
    const device = (await db.query(`SELECT id, "userId" FROM devices WHERE id=$1`, [deviceId])).rows[0];
    record('test device record exists', Boolean(device));
    const key = (await db.query(`SELECT k.*, a.package_name, a.cert_digests FROM r6_device_keys k LEFT JOIN r6_agent_applications a ON a.id=k.application_id WHERE k.device_id=$1 AND k.status='active'`, [deviceId])).rows[0];
    record('an active key is registered for the device', Boolean(key));
    if (!key) return;
    record('key was created from an approved agent application', Boolean(key.application_id), key.package_name);
    record('key is bound to the device owner', device && key.user_id === device.userId, `owner ${key.user_id}`);
    record('key platform is android', key.platform === 'android');
    record('key was enrolled recently', Date.now() - new Date(key.created_at).getTime() < minutes * 60_000, key.created_at.toISOString());
    record('key fingerprint and attestation evidence hash are recorded', /^[a-f0-9]{64}$/.test(key.key_fingerprint || '') && Boolean(key.attestation_evidence_hash));
    const auth = (await db.query(`SELECT * FROM r6_challenges WHERE device_id=$1 AND kind='agent_authorization' AND consumed_at IS NOT NULL AND application_id=$2 ORDER BY consumed_at DESC LIMIT 1`, [deviceId, key.application_id])).rows[0];
    record('an owner-issued authorization for this device and application was consumed', Boolean(auth));
    if (auth) record('the authorization was issued to the key owner', auth.user_id === key.user_id);
    if (auth && process.env.AGENT_AUTH_CODE) record('the consumed authorization is the code you supplied (the attestation challenge)', hash(process.env.AGENT_AUTH_CODE) === auth.nonce_hash, 'compared by hash; code not printed');
    const audit = (await db.query(`SELECT action, outcome FROM r6_audit WHERE device_id=$1 ORDER BY id DESC LIMIT 20`, [deviceId])).rows;
    record('audit shows authorization issued and enrollment accepted', audit.some((r) => r.action === 'agent_authorize' && r.outcome === 'issued') && audit.some((r) => ['enroll', 'rotate'].includes(r.action) && r.outcome === 'accepted'));
    const nonces = (await db.query(`SELECT count(*)::int c FROM r6_request_nonces WHERE key_id=$1`, [key.id])).rows[0].c;
    record('the server accepted at least one signed request from this key (press "Check signed connection" in the app)', nonces > 0, `${nonces} verified request(s)`);
    results.push(check('keyId', true, key.id));
  } finally { await db.end(); }
}

async function verifyRevocation() {
  const deviceId = option('device-id') || fail('--device-id is required');
  const db = await database();
  try {
    const keys = (await db.query(`SELECT k.status, k.revoked_reason, a.status AS app_status FROM r6_device_keys k LEFT JOIN r6_agent_applications a ON a.id=k.application_id WHERE k.device_id=$1 ORDER BY k.created_at DESC LIMIT 1`, [deviceId])).rows[0];
    record('the device key exists', Boolean(keys));
    if (!keys) return;
    record('the application is revoked', keys.app_status === 'revoked', keys.app_status);
    record('the device key is revoked', keys.status === 'revoked', keys.revoked_reason);
    console.log('Now press "Check signed connection" in the app: it must show 403 AGENT_APPLICATION_NOT_APPROVED (or DEVICE_NOT_ENROLLED). A request already past authorization when the revocation committed can still complete; that window is documented, not hidden.');
  } finally { await db.end(); }
}

(async () => {
  const commands = { preflight, 'verify-enrollment': verifyEnrollment, 'verify-revocation': verifyRevocation };
  if (!commands[command]) fail('Usage: certify-r6-enrollment.cjs preflight|verify-enrollment|verify-revocation (see the file header)');
  await commands[command]();
  const dir = path.join(__dirname, 'evidence'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${command}.json`);
  fs.writeFileSync(file, sanitize(JSON.stringify({ command, at: new Date().toISOString(), results }, null, 2)));
  const failed = results.filter((r) => !r.ok);
  console.log(`\nEvidence written to ${file}\n${failed.length ? `${failed.length} check(s) FAILED` : 'All checks passed'}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(sanitize(e.message)); process.exit(1); });
