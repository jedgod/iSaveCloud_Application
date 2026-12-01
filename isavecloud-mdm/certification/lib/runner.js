'use strict';
const crypto = require('crypto');
const {assertSafeTarget, OwnedDevices} = require('./guards');
const {createClient, tokenSource} = require('./client');
const {Report} = require('./report');
const {DEVICE_CLASSES, buildSteps} = require('./scenarios');

/**
 * Runs the certification steps in order. Operator-only steps are satisfied from an attestation map `{S04: {result: 'pass'|'fail', operator, note}}`
 * (a person signs for what they saw on the device) or an interactive `ask` callback; with neither, they stay manual-pending and the verdict cannot be PASSED.
 * Once a blocking step fails, later steps that depend on the device are skipped rather than run against unknown state.
 */
async function runCertification(options) {
  const {target, deviceClass, operator, deviceDescription, attestations = {}, ask, rehearsal = false, fetchImpl, token, otherToken, sleep, now = Date.now} = options;
  if (!DEVICE_CLASSES[deviceClass]) throw new Error(`Unknown device class "${deviceClass}". One of: ${Object.keys(DEVICE_CLASSES).join(', ')}`);
  const safe = assertSafeTarget({target, confirmEnvironment: options.confirmEnvironment, allowedHosts: options.allowedHosts, forbiddenHosts: options.forbiddenHosts});
  if (rehearsal && !safe.loopback) throw new Error('A rehearsal may only run against a loopback target.');

  const report = new Report({target: `${safe.host}`, deviceClass, operator: operator ?? null, deviceDescription: deviceDescription ?? null, rehearsal, runId: undefined});
  const runId = crypto.randomBytes(4).toString('hex');
  report.meta.runId = runId;
  const getToken = token ? () => token : tokenSource();
  const client = createClient({baseUrl: target, getToken, fetchImpl, onStepUp: options.onStepUp, onNewToken: options.onNewToken});
  const ctx = {
    client, runId, owned: new OwnedDevices(), sleep, otherClient: otherToken ? createClient({baseUrl: target, getToken: () => otherToken, fetchImpl}) : null,
    pollMs: options.pollMs ?? 3000, enrollTimeoutMs: options.enrollTimeoutMs ?? 10 * 60_000, commandTimeoutMs: options.commandTimeoutMs ?? 5 * 60_000,
    allowDestructive: Boolean(options.allowDestructive), erasePhrase: options.erasePhrase, managedAppleId: options.managedAppleId,
  };
  const health = await client.get('health').catch(() => null);
  report.meta.service = health?.body ? `${health.body.service ?? 'isavecloud-mdm'} ${health.body.version ?? ''}`.trim() : 'unreachable';

  let aborted = null;
  for (const step of buildSteps(deviceClass)) {
    const base = {id: step.id, title: step.title, gate: step.gate, automated: step.automated};
    if (aborted && step.automated === true && step.id !== 'S22') { report.add({...base, status: 'skipped', note: `Not run: ${aborted}`}); continue; }
    if (aborted && !step.automated) { report.add({...base, status: 'skipped', note: `Not run: ${aborted}`}); continue; }
    if (!step.automated) {
      let answer = attestations[step.id];
      if (!answer && ask) answer = await ask(step);
      if (!answer) report.add({...base, status: 'manual-pending', note: step.prompt});
      else report.add({...base, status: answer.result === 'pass' ? 'pass' : 'fail', operator: answer.operator ?? operator ?? null, note: answer.note ?? step.prompt, evidence: answer.evidence});
      continue;
    }
    try {
      const out = await step.run(ctx);
      report.add({...base, status: out.status, evidence: out.evidence, note: out.note});
      if (out.status === 'fail' && ['S05', 'S07', 'S08'].includes(step.id)) aborted = `${step.id} failed, so there is no verified device to act on`;
      if (out.status === 'blocked') aborted = `${step.id} is blocked`;
    } catch (error) {
      report.add({...base, status: 'fail', note: `Error: ${error.message}`});
      if (['S05', 'S07', 'S08'].includes(step.id)) aborted = `${step.id} errored`;
    }
  }
  return report.finish({key: options.reportKey});
}

module.exports = {runCertification};
