'use strict';
/**
 * Safety guards for the certification harness. The harness drives the PUBLIC user API of an MDM deployment with a dedicated test account and
 * only ever commands devices it enrolled itself in the current run. These guards make "it ran against production by accident" impossible
 * without several deliberate, visible steps.
 */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

class SafetyError extends Error {}

const list = value => String(value || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);

/**
 * A remote target must (1) be HTTPS, (2) be explicitly allow-listed in CERT_ALLOWED_HOSTS, (3) not be in CERT_FORBIDDEN_HOSTS, and (4) be retyped by the
 * operator with --confirm-environment <host>. Loopback targets (local development and rehearsal) need none of that.
 */
function assertSafeTarget({target, confirmEnvironment, allowedHosts = process.env.CERT_ALLOWED_HOSTS, forbiddenHosts = process.env.CERT_FORBIDDEN_HOSTS}) {
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new SafetyError('--target must be a full URL such as https://mdm.staging.example.com');
  }
  const host = url.hostname.toLowerCase();
  if (LOOPBACK.has(host)) return {host, loopback: true};
  if (url.protocol !== 'https:') throw new SafetyError('Remote targets must use https://');
  if (list(forbiddenHosts).includes(host)) throw new SafetyError(`${host} is listed in CERT_FORBIDDEN_HOSTS (for example production). Refusing.`);
  if (!list(allowedHosts).includes(host)) {
    throw new SafetyError(`${host} is not in CERT_ALLOWED_HOSTS. Add the staging host there deliberately; production must never be added.`);
  }
  if (String(confirmEnvironment || '').toLowerCase() !== host) {
    throw new SafetyError(`Retype the target host to confirm the environment: --confirm-environment ${host}`);
  }
  return {host, loopback: false};
}

/** Erasing a device is irreversible. It needs the flag AND the exact phrase, and only company-class test devices ever qualify. */
const ERASE_PHRASE = 'I AM ERASING A TEST DEVICE';
function assertEraseAllowed({allowDestructive, phrase, deviceClass}) {
  if (!allowDestructive) return {allowed: false, reason: 'destructive steps are off (use --allow-destructive)'};
  if (phrase !== ERASE_PHRASE) return {allowed: false, reason: `the confirmation phrase must be exactly "${ERASE_PHRASE}"`};
  if (!['ios-supervised', 'android-fully-managed'].includes(deviceClass)) return {allowed: false, reason: 'only company-owned device classes can be erased'};
  return {allowed: true};
}

/** The harness may only command devices it enrolled in this run. */
class OwnedDevices {
  constructor() {
    this.ids = new Set();
  }
  add(id) {
    this.ids.add(id);
  }
  assert(id) {
    if (!this.ids.has(id)) throw new SafetyError(`Refusing to act on device ${id}: it was not enrolled by this certification run.`);
  }
}

/** Never print or record credentials. */
function redact(value) {
  return JSON.parse(JSON.stringify(value ?? null, (key, v) => (/token|secret|authorization|password|magic|qrcode|profileurl/i.test(key) ? '[redacted]' : v)));
}

module.exports = {SafetyError, assertSafeTarget, assertEraseAllowed, ERASE_PHRASE, OwnedDevices, redact};
