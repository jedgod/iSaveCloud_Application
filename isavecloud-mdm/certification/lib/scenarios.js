'use strict';
const {assertEraseAllowed} = require('./guards');
const {waitFor} = require('./client');

/**
 * The four device classes the closure gates require. `enroll` is the body of the public enrollment request; `full` says whether device-wide control
 * is expected to be available (company-owned and supervised / Device Owner) or must be refused (personal devices).
 */
const DEVICE_CLASSES = {
  'ios-byod': {platform: 'IOS', full: false, path: 'enrollments/apple', enroll: {platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_USER_ENROLLMENT'}, consent: 'PERSONAL', needsManagedAppleId: true},
  'ios-supervised': {platform: 'IOS', full: true, path: 'enrollments/apple', enroll: {platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'}, consent: 'COMPANY'},
  'android-work-profile': {platform: 'ANDROID', full: false, path: 'android/enrollments', enroll: {ownership: 'PERSONAL', enrollmentType: 'ANDROID_WORK_PROFILE'}, consent: 'PERSONAL'},
  'android-fully-managed': {platform: 'ANDROID', full: true, path: 'android/enrollments', enroll: {ownership: 'COMPANY', enrollmentType: 'ANDROID_FULLY_MANAGED'}, consent: 'COMPANY'},
};

const listOf = body => (Array.isArray(body) ? body : body?.devices ?? body?.items ?? []);
const capOf = (device, command) => (device.capabilities ?? []).find(c => c.command === command);
const pass = (evidence, note) => ({status: 'pass', evidence, note});
const fail = (evidence, note) => ({status: 'fail', evidence, note});
const check = (ok, evidence, note) => (ok ? pass(evidence) : fail(evidence, note));

/** Waits for a command to reach a terminal state (the device really answered), never trusting "queued" or "sent" as success. */
async function commandOutcome(ctx, id, timeoutMs) {
  const result = await waitFor(async () => {
    const res = await ctx.client.get(`commands?deviceId=${ctx.device.id}`);
    const cmd = listOf(res.body).find(c => c.id === id) ?? (res.body?.commands ?? []).find(c => c.id === id);
    return {done: cmd && ['ACKNOWLEDGED', 'ERROR', 'EXPIRED', 'CANCELLED'].includes(cmd.status), value: cmd};
  }, {timeoutMs, intervalMs: ctx.pollMs, describe: `command ${id}`, sleep: ctx.sleep});
  return result.ok ? result.value : {status: 'TIMEOUT'};
}

/**
 * Steps, in order. `manual` steps are things only a person holding the device can attest ("the privacy notice was shown before enrollment").
 * Automated steps drive the user API and read back server state. `gate` ties each step to a PRODUCTION_CLOSURE item.
 */
function buildSteps(deviceClass) {
  const spec = DEVICE_CLASSES[deviceClass];
  const steps = [];
  const auto = (id, title, gate, run) => steps.push({id, title, gate, automated: true, run});
  const manual = (id, title, gate, prompt) => steps.push({id, title, gate, automated: false, prompt});

  auto('S01', 'Service is healthy and provider credentials are not near expiry', 'ops', async ctx => {
    const res = await ctx.client.get('health');
    return check(res.ok && res.body.credentialsOk !== false, {status: res.status, credentialsOk: res.body.credentialsOk, credentials: res.body.credentials}, 'Health failed or a provider credential is expiring/unreadable');
  });
  auto('S02', 'Plan entitles device management and is not lapsed', 'subscription', async ctx => {
    const res = await ctx.client.get('entitlements');
    return check(res.ok && !res.body.lapsed, {status: res.status, plan: res.body.plan, lapsed: res.body.lapsed, limit: res.body.deviceLimit}, 'Test account plan lapsed or not entitled');
  });
  auto('S03', 'Consent disclosure for this ownership class is published and versioned', 'byod-privacy', async ctx => {
    const res = await ctx.client.get(`consent?kind=${spec.consent}`);
    ctx.consentVersion = res.body.version;
    return check(res.ok && Boolean(res.body.version && res.body.text), {status: res.status, version: res.body.version}, 'No consent text');
  });
  manual('S04', 'The consent text on screen matches what the user API returned, and the person was told what is NOT visible/managed', 'byod-privacy',
    spec.full ? 'Read the company-device disclosure. Does it say Lost Mode and erase are possible?' : 'Read the personal-device disclosure. Does it say personal apps, photos, messages, browsing and location are not visible, and that device-wide lock/erase are impossible?');

  auto('S05', 'Enrollment is issued (step-up honoured) and the one-time credential is never logged', 'enrollment', async ctx => {
    ctx.baseline = new Set(listOf((await ctx.client.get('devices')).body).map(d => d.id));
    const body = {...spec.enroll, consentVersion: ctx.consentVersion, ...(spec.needsManagedAppleId ? {managedAppleId: ctx.managedAppleId} : {})};
    if (spec.needsManagedAppleId && !ctx.managedAppleId) return {status: 'blocked', evidence: {}, note: 'Set CERT_MANAGED_APPLE_ID to the Managed Apple ID of the test person'};
    const res = await ctx.client.post(spec.path, body);
    ctx.enrollment = res.body; // held in memory only; the report redacts urls/tokens/qr codes
    return check(res.ok, {status: res.status, code: res.body.code, hasCredential: Boolean(res.body.profileUrl || res.body.qrCode || res.body.enrollmentToken)}, `Enrollment refused: ${res.body.code ?? res.status}`);
  });
  manual('S06', spec.platform === 'ANDROID' ? 'Enroll the test device now using the QR code / token (not recorded in this report)' : 'Install the profile on the test device now (open the one-time link in Safari)', 'enrollment',
    `Perform the enrollment on the physical ${deviceClass} device and wait until the device finishes the flow.`);
  auto('S07', 'A NEW device appears for this account, with the expected platform and ownership', 'enrollment', async ctx => {
    const found = await waitFor(async () => {
      const devices = listOf((await ctx.client.get('devices')).body).filter(d => !ctx.baseline.has(d.id));
      return {done: devices.length > 0, value: devices[0]};
    }, {timeoutMs: ctx.enrollTimeoutMs, intervalMs: ctx.pollMs, describe: 'new device', sleep: ctx.sleep});
    if (!found.ok) return fail({}, 'No new device appeared in time');
    ctx.device = found.value;
    ctx.owned.add(ctx.device.id);
    const wantOwnership = spec.enroll.ownership;
    return check(ctx.device.ownership === wantOwnership && String(ctx.device.platform).startsWith(spec.platform === 'ANDROID' ? 'ANDROID' : 'I'),
      {deviceId: ctx.device.id, platform: ctx.device.platform, ownership: ctx.device.ownership, enrollmentType: ctx.device.enrollmentType, status: ctx.device.status}, 'Device ownership/platform differs from what was requested');
  });
  auto('S08', 'Device check-in is real: it reports in and becomes ACTIVE', 'enrollment', async ctx => {
    const res = await waitFor(async () => {
      const d = listOf((await ctx.client.get('devices')).body).find(x => x.id === ctx.device.id);
      return {done: d && d.status === 'ACTIVE', value: d};
    }, {timeoutMs: ctx.enrollTimeoutMs, intervalMs: ctx.pollMs, describe: 'ACTIVE', sleep: ctx.sleep});
    if (res.ok) ctx.device = res.value;
    return check(res.ok, {status: res.value?.status ?? res.last?.value?.status, enrollmentState: res.value?.enrollmentState}, 'Device never became ACTIVE');
  });

  auto('S09', spec.full ? 'Company device: management is verified and device-wide controls are offered' : 'Personal device: every device-wide control is refused as blocked_byod', 'byod-privacy', async ctx => {
    const caps = ['EraseDevice', 'DeviceLock', 'EnableLostMode', 'RestartDevice'].map(c => ({c, s: capOf(ctx.device, c)?.status}));
    const ok = spec.full ? caps.every(x => x.s === 'available' || x.s === 'stale' || x.s === 'enrollment_required') && ctx.device.enrollmentState !== 'NOT_ENROLLED' : caps.every(x => x.s === 'blocked_byod');
    return check(ok, {capabilities: caps, enrollmentState: ctx.device.enrollmentState, isSupervised: ctx.device.isSupervised}, 'Capabilities do not match the ownership class');
  });
  if (!spec.full) {
    auto('S10', 'API refuses erase, lock and lost mode on a personal device even when asked directly', 'byod-privacy', async ctx => {
      ctx.owned.assert(ctx.device.id);
      const results = [];
      for (const type of ['EraseDevice', 'DeviceLock', 'EnableLostMode']) {
        const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type, params: type === 'EnableLostMode' ? {message: 'cert'} : {}}, {'idempotency-key': `cert-${ctx.runId}-${type}`});
        results.push({type, status: res.status, code: res.body.code});
      }
      return check(results.every(r => r.status >= 400 && r.status < 500), {results}, 'A device-wide command was not refused on a personal device');
    });
    manual('S11', 'On the personal device: confirm the person can remove management themselves, and that personal apps/photos are untouched', 'byod-privacy', 'Remove the management/work profile from the device settings. Did it remove without a password and leave personal data intact?');
  }

  auto('S12', 'Inventory command round-trips: queued, sent, answered by the real device', 'commands', async ctx => {
    ctx.owned.assert(ctx.device.id);
    const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'DeviceInformation'}, {'idempotency-key': `cert-${ctx.runId}-info`});
    if (!res.ok) return fail({status: res.status, code: res.body.code}, 'DeviceInformation refused');
    const outcome = await commandOutcome(ctx, res.body.id, ctx.commandTimeoutMs);
    return check(outcome.status === 'ACKNOWLEDGED', {commandId: res.body.id, finalStatus: outcome.status}, 'The device did not acknowledge the inventory command');
  });
  auto('S13', 'Inventory respects the privacy allow-list for this class', 'byod-privacy', async ctx => {
    const d = listOf((await ctx.client.get('devices')).body).find(x => x.id === ctx.device.id);
    const text = JSON.stringify(d ?? {});
    const forbidden = /(installedApps|applicationList|location|latitude|longitude|browsing|photos|messages)/i.test(text);
    const personalSerial = !spec.full && Boolean(d?.serialNumber);
    return check(!forbidden && !personalSerial, {forbiddenFieldPresent: forbidden, serialExposedOnPersonalDevice: personalSerial}, 'Inventory exposed data the class must not hold');
  });
  auto('S14', 'Idempotency: repeating the same request does not create a second command', 'commands', async ctx => {
    const key = `cert-${ctx.runId}-idem`;
    const a = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'DeviceInformation'}, {'idempotency-key': key});
    const b = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'DeviceInformation'}, {'idempotency-key': key});
    return check(a.ok && b.ok && a.body.id === b.body.id, {first: a.body.id, second: b.body.id}, 'Same Idempotency-Key produced different commands');
  });
  auto('S15', 'The in-lost-mode and cross-tenant boundary: another account cannot see or command this device', 'tenant-isolation', async ctx => {
    if (!ctx.otherClient) return {status: 'skipped', evidence: {}, note: 'Set CERT_OTHER_ACCESS_TOKEN (a second test account) to run this check'};
    const read = await ctx.otherClient.get(`devices/${ctx.device.id}`);
    const write = await ctx.otherClient.post('commands', {deviceId: ctx.device.id, type: 'DeviceInformation'});
    return check([403, 404].includes(read.status) && write.status >= 400 && write.status < 500, {read: read.status, write: write.status}, 'A second account could reach this device');
  });

  if (spec.full) {
    auto('S16', 'Lost Mode on: the provider and the device both report it (not just "queued")', 'commands', async ctx => {
      ctx.owned.assert(ctx.device.id);
      const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'EnableLostMode', params: {message: 'Certification test: please return', phoneNumber: '0000'}}, {'idempotency-key': `cert-${ctx.runId}-lost-on`});
      if (!res.ok) return fail({status: res.status, code: res.body.code}, 'EnableLostMode refused');
      const outcome = await commandOutcome(ctx, res.body.id, ctx.commandTimeoutMs);
      return check(outcome.status === 'ACKNOWLEDGED', {commandId: res.body.id, finalStatus: outcome.status}, 'Lost Mode was not acknowledged');
    });
    manual('S17', 'Look at the device: is the lost-mode message and phone number visible, and is the device unusable?', 'commands', 'Confirm on the physical device.');
    auto('S18', 'Lost Mode off restores the device', 'commands', async ctx => {
      const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'DisableLostMode'}, {'idempotency-key': `cert-${ctx.runId}-lost-off`});
      if (!res.ok) return fail({status: res.status, code: res.body.code}, 'DisableLostMode refused');
      const outcome = await commandOutcome(ctx, res.body.id, ctx.commandTimeoutMs);
      return check(outcome.status === 'ACKNOWLEDGED', {commandId: res.body.id, finalStatus: outcome.status}, 'Lost Mode was not cleared');
    });
    manual('S19', 'Confirm the device is back to normal and the message is gone', 'commands', 'Confirm on the physical device.');
    auto('S20', 'Erase needs a second approver: the requester cannot self-approve', 'commands', async ctx => {
      const erase = assertEraseAllowed({allowDestructive: ctx.allowDestructive, phrase: ctx.erasePhrase, deviceClass});
      if (!erase.allowed) return {status: 'skipped', evidence: {}, note: `Erase not attempted: ${erase.reason}. This is the normal result of a non-destructive run.`};
      ctx.owned.assert(ctx.device.id);
      const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'EraseDevice', confirmation: ctx.device.serialNumber ?? ctx.device.id}, {'idempotency-key': `cert-${ctx.runId}-erase`});
      if (res.status === 202 || res.ok) {
        const self = await ctx.client.post(`commands/${res.body.id}/approval`, {approved: true});
        return check(res.body.status === 'AWAITING_APPROVAL' && self.status >= 400, {queuedStatus: res.body.status, selfApproval: self.status, code: self.body.code}, 'Erase was not held for a different approver');
      }
      return fail({status: res.status, code: res.body.code}, 'Erase could not be queued');
    });
  }

  manual('S21', 'Wake-up, not trust: with the device offline then online, the command arrives only after a genuine check-in', 'commands', 'Put the device in airplane mode, queue a DeviceInformation from the dashboard, wait 2 minutes, disable airplane mode. Did it arrive and complete only after reconnecting?');
  auto('S22', 'Retire/leave cleans management data and the device is no longer commandable', 'enrollment', async ctx => {
    // Cleanup step: it still runs after an aborted run so an enrolled test device is retired, but with no device there is nothing to retire.
    if (!ctx.device) return {status: 'skipped', evidence: {}, note: 'No device was enrolled in this run, so there is nothing to retire'};
    ctx.owned.assert(ctx.device.id);
    const res = await ctx.client.post('commands', {deviceId: ctx.device.id, type: 'RetireDevice'}, {'idempotency-key': `cert-${ctx.runId}-retire`});
    if (!res.ok) return fail({status: res.status, code: res.body.code}, 'RetireDevice refused');
    const outcome = await commandOutcome(ctx, res.body.id, ctx.commandTimeoutMs);
    const after = await ctx.client.get(`devices/${ctx.device.id}`);
    return check(outcome.status === 'ACKNOWLEDGED' && ['RETIRED', 'RETIRING'].includes(after.body.status), {finalStatus: outcome.status, deviceStatus: after.body.status}, 'The device was not retired');
  });
  manual('S23', 'On the device: management/work data is gone, personal data (if any) is intact', 'byod-privacy', 'Confirm on the physical device.');
  return steps;
}

module.exports = {DEVICE_CLASSES, buildSteps, listOf};
