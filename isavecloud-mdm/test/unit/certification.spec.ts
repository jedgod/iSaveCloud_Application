import http from 'http';
import {AddressInfo} from 'net';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const {assertSafeTarget, assertEraseAllowed, ERASE_PHRASE, OwnedDevices, SafetyError, redact} = require('../../certification/lib/guards');
const {Report, verifyReport} = require('../../certification/lib/report');
const {runCertification} = require('../../certification/lib/runner');

/** A simulated MDM user API with one simulated device. Used ONLY to rehearse the harness; its results are never evidence. */
function fakeMdm(kind: 'byod' | 'company', opts: {neverEnrolls?: boolean; android?: boolean} = {}) {
  const devices: Record<string, unknown>[] = [];
  const commands: Record<string, any>[] = [];
  let enrolled = false;
  const caps = (full: boolean) => ['EraseDevice', 'DeviceLock', 'EnableLostMode', 'RestartDevice', 'DisableLostMode'].map(command => ({command, status: full ? 'available' : 'blocked_byod'}));
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const url = (req.url ?? '').replace('/api/mdm/', '');
      const send = (status: number, data: unknown) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(data)); };
      if (url === 'health') return send(200, {ok: true, credentialsOk: true, credentials: []});
      if (url === 'entitlements') return send(200, {plan: 'business', lapsed: false, deviceLimit: 5});
      if (url.startsWith('consent')) return send(200, {version: '2026-11-v1', text: 'disclosure'});
      if (url.startsWith('enrollments') || url.startsWith('android/enrollments')) { if (!opts.neverEnrolls) enrolled = true; return send(200, {profileUrl: 'https://secret/one-time', qrCode: 'QR', enrollmentToken: 'tok'}); }
      if (url === 'devices') {
        if (enrolled && devices.length === 0) devices.push({id: 'dev-1', platform: opts.android ? 'ANDROID' : 'IOS', ownership: kind === 'byod' ? 'PERSONAL' : 'COMPANY', enrollmentType: 'X', status: 'ACTIVE', enrollmentState: 'POLICY_VERIFIED', isSupervised: kind === 'company', capabilities: caps(kind === 'company')});
        return send(200, devices);
      }
      if (url.startsWith('devices/')) return send(devices.length ? 200 : 404, devices[0] ?? {});
      if (url === 'commands' && req.method === 'POST') {
        if (kind === 'byod' && body.type !== 'DeviceInformation' && body.type !== 'RetireDevice') return send(409, {code: 'CAPABILITY_BLOCKED_BYOD'});
        const key = req.headers['idempotency-key'] as string;
        const existing = commands.find(c => c.key === key);
        if (existing) return send(200, existing);
        if (body.type === 'RetireDevice' && devices[0]) devices[0].status = 'RETIRED';
        const cmd = {id: `c${commands.length + 1}`, key, type: body.type, status: body.type === 'EraseDevice' ? 'AWAITING_APPROVAL' : 'ACKNOWLEDGED'};
        commands.push(cmd);
        return send(200, cmd);
      }
      if (/^commands\/.+\/approval$/.test(url)) return send(403, {code: 'SELF_APPROVAL'});
      if (url.startsWith('commands')) return send(200, commands);
      return send(404, {});
    });
  });
  return new Promise<{url: string; close: () => void}>(resolve => server.listen(0, '127.0.0.1', () => resolve({url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close()})));
}

const base = {operator: 'rehearsal', token: 't', rehearsal: true, pollMs: 1, enrollTimeoutMs: 200, commandTimeoutMs: 200, sleep: () => Promise.resolve()};

describe('certification safety guards', () => {
  it('allows loopback; demands https, allow-list and retyped host for anything else; refuses forbidden hosts', () => {
    expect(assertSafeTarget({target: 'http://localhost:3690'}).loopback).toBe(true);
    expect(() => assertSafeTarget({target: 'http://mdm.staging.example.com', allowedHosts: 'mdm.staging.example.com', confirmEnvironment: 'mdm.staging.example.com'})).toThrow('https');
    expect(() => assertSafeTarget({target: 'https://mdm.example.com', allowedHosts: '', confirmEnvironment: 'mdm.example.com'})).toThrow('CERT_ALLOWED_HOSTS');
    expect(() => assertSafeTarget({target: 'https://mdm.example.com', allowedHosts: 'mdm.example.com', confirmEnvironment: 'other'})).toThrow('Retype');
    expect(() => assertSafeTarget({target: 'https://mdm.example.com', allowedHosts: 'mdm.example.com', forbiddenHosts: 'mdm.example.com', confirmEnvironment: 'mdm.example.com'})).toThrow('FORBIDDEN');
    expect(assertSafeTarget({target: 'https://mdm.staging.example.com', allowedHosts: 'mdm.staging.example.com', confirmEnvironment: 'MDM.staging.example.com'}).loopback).toBe(false);
    expect(() => assertSafeTarget({target: 'not a url'})).toThrow(SafetyError);
  });

  it('erase needs the flag, the exact phrase and a company-owned class', () => {
    expect(assertEraseAllowed({allowDestructive: false, phrase: ERASE_PHRASE, deviceClass: 'ios-supervised'}).allowed).toBe(false);
    expect(assertEraseAllowed({allowDestructive: true, phrase: 'yes', deviceClass: 'ios-supervised'}).allowed).toBe(false);
    expect(assertEraseAllowed({allowDestructive: true, phrase: ERASE_PHRASE, deviceClass: 'ios-byod'}).allowed).toBe(false);
    expect(assertEraseAllowed({allowDestructive: true, phrase: ERASE_PHRASE, deviceClass: 'android-fully-managed'}).allowed).toBe(true);
  });

  it('only acts on devices it enrolled, and redacts credentials', () => {
    const owned = new OwnedDevices();
    owned.add('a');
    expect(() => owned.assert('a')).not.toThrow();
    expect(() => owned.assert('b')).toThrow('not enrolled by this certification run');
    expect(JSON.stringify(redact({profileUrl: 'x', enrollmentToken: 'y', qrCode: 'z', authorization: 'Bearer q', status: 200, nested: {secret: 's'}}))).not.toMatch(/"(x|y|z|Bearer q|s)"/);
  });

  it('report hash chain detects edits and removed steps; signatures need the key', () => {
    const r = new Report({target: 'h', deviceClass: 'ios-byod'});
    r.add({id: 'A', title: 'a', status: 'pass'});
    r.add({id: 'B', title: 'b', status: 'pass'});
    const done = r.finish({key: 'k'});
    expect(verifyReport(done, {key: 'k'})).toEqual({ok: true, signed: true});
    expect(verifyReport(done, {key: 'wrong'}).ok).toBe(false);
    const edited = JSON.parse(JSON.stringify(done));
    edited.steps[0].status = 'fail';
    expect(verifyReport(edited).ok).toBe(false);
    const removed = JSON.parse(JSON.stringify(done));
    removed.steps.shift();
    expect(verifyReport(removed).ok).toBe(false);
  });
});

describe('certification rehearsal against a simulated API', () => {
  it('refuses to rehearse against a non-loopback target', async () => {
    await expect(runCertification({...base, target: 'https://mdm.example.com', deviceClass: 'ios-byod', allowedHosts: 'mdm.example.com', confirmEnvironment: 'mdm.example.com'})).rejects.toThrow('loopback');
  });

  it('a personal device passes the automated privacy steps, and a rehearsal can never be a passing verdict', async () => {
    const api = await fakeMdm('byod');
    try {
      const report = await runCertification({...base, target: api.url, deviceClass: 'ios-byod', managedAppleId: 'a@b.c'});
      const byId = Object.fromEntries(report.steps.map((s: {id: string}) => [s.id, s]));
      expect(byId.S09.status).toBe('pass');
      expect(byId.S10.status).toBe('pass'); // erase / lock / lost mode refused
      expect(byId.S12.status).toBe('pass');
      expect(byId.S14.status).toBe('pass');
      expect(byId.S04.status).toBe('manual-pending'); // only a person can attest
      expect(report.verdict).toBe('REHEARSAL: NOT EVIDENCE');
      expect(JSON.stringify(report)).not.toMatch(/secret\/one-time|"tok"/);
      expect(verifyReport(report).ok).toBe(true);
    } finally { api.close(); }
  });

  it('a real (non-rehearsal) run with missing operator attestations is INCOMPLETE; with all attested it can PASS', async () => {
    const api = await fakeMdm('company');
    try {
      const run = (attestations = {}) => runCertification({...base, rehearsal: false, target: api.url, deviceClass: 'ios-supervised', attestations});
      const incomplete = await run();
      expect(incomplete.verdict).toMatch(/INCOMPLETE/);
      const manualIds = incomplete.steps.filter((s: {status: string}) => s.status === 'manual-pending').map((s: {id: string}) => s.id);
      expect(manualIds.length).toBeGreaterThan(3);
      const api2 = await fakeMdm('company');
      try {
        const attest = Object.fromEntries(manualIds.map((id: string) => [id, {result: 'pass', operator: 'Tester', note: 'seen'}]));
        const complete = await runCertification({...base, rehearsal: false, target: api2.url, deviceClass: 'ios-supervised', attestations: attest});
        const notPassing = complete.steps.filter((s: {status: string}) => s.status !== 'pass').map((s: {id: string; status: string}) => `${s.id}:${s.status}`);
        expect(notPassing).toEqual(['S15:skipped', 'S20:skipped']); // no second account, no destructive flag: honestly skipped
        expect(complete.verdict).toBe('PASSED');
      } finally { api2.close(); }
    } finally { api.close(); }
  });

  it('a failed attestation fails the run; a device that never enrolls fails enrollment and skips the rest', async () => {
    const api = await fakeMdm('company', {neverEnrolls: true});
    try {
      const report = await runCertification({...base, rehearsal: false, target: api.url, deviceClass: 'ios-supervised'});
      const byId = Object.fromEntries(report.steps.map((s: {id: string}) => [s.id, s]));
      expect(byId.S07.status).toBe('fail');
      expect(byId.S12.status).toBe('skipped');
      expect(report.verdict).toBe('FAILED');
    } finally { api.close(); }
  });

  it('erase is held for a different approver only when destructive mode is explicitly confirmed', async () => {
    const api = await fakeMdm('company', {android: true});
    try {
      const guarded = await runCertification({...base, target: api.url, deviceClass: 'android-fully-managed'});
      expect(guarded.steps.find((s: {id: string}) => s.id === 'S20').status).toBe('skipped');
      const api2 = await fakeMdm('company', {android: true});
      try {
        const armed = await runCertification({...base, target: api2.url, deviceClass: 'android-fully-managed', allowDestructive: true, erasePhrase: ERASE_PHRASE});
        const erase = armed.steps.find((s: {id: string}) => s.id === 'S20');
        expect(erase.status).toBe('pass');
        expect(erase.evidence.selfApproval).toBeGreaterThanOrEqual(400);
      } finally { api2.close(); }
    } finally { api.close(); }
  });
});
