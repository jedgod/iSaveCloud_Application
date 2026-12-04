import {spawn} from 'node:child_process';
import {createServer, IncomingMessage, Server, ServerResponse} from 'node:http';
import {mkdtempSync, readFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {AddressInfo} from 'node:net';

const script = join(__dirname, '..', '..', 'scripts', 'check-health.js');

/** Runs the script against local fake health and webhook servers. It must be async: a blocking spawn would starve the fake servers. */
function run(env: Record<string, string>): Promise<{code: number | null; out: string}> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script], {env: {PATH: process.env.PATH ?? '', ...env}});
    let out = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (out += d));
    child.on('close', code => resolve({code, out}));
  });
}

describe('scripts/check-health.js', () => {
  let health: Server;
  let hook: Server;
  let healthBody: object | null = {ok: true, credentialsOk: true, deadOutbox: 0};
  let healthStatus = 200;
  const alerts: Array<Record<string, unknown>> = [];
  let dir: string;
  let stateFile: string;
  let healthUrl: string;
  let hookUrl: string;

  beforeAll(async () => {
    health = createServer((_req: IncomingMessage, res: ServerResponse) => {
      res.statusCode = healthStatus;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(healthBody));
    });
    hook = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => { alerts.push(JSON.parse(body)); res.statusCode = 200; res.end('ok'); });
    });
    health.listen(0, '127.0.0.1');
    hook.listen(0, '127.0.0.1');
    await Promise.all([once(health, 'listening'), once(hook, 'listening')]);
    healthUrl = `http://127.0.0.1:${(health.address() as AddressInfo).port}/h`;
    hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/w`;
  });

  afterAll(() => { health.close(); hook.close(); });

  beforeEach(() => {
    alerts.length = 0;
    healthBody = {ok: true, credentialsOk: true, deadOutbox: 0};
    healthStatus = 200;
    dir = mkdtempSync(join(tmpdir(), 'mdm-health-'));
    stateFile = join(dir, 'state.json');
  });
  afterEach(() => rmSync(dir, {recursive: true, force: true}));

  const env = (extra: Record<string, string> = {}) => ({MDM_HEALTH_URL: healthUrl, MDM_ALERT_WEBHOOK_URL: hookUrl, MDM_ALERT_STATE_FILE: stateFile, ...extra});

  it('is quiet and exits 0 when everything is healthy', async () => {
    const result = await run(env());
    expect(result.code).toBe(0);
    expect(alerts).toEqual([]);
  });

  it('alerts when the service is UNREACHABLE (the most important case) and exits 1', async () => {
    const result = await run(env({MDM_HEALTH_URL: 'http://127.0.0.1:9/h'}));
    expect(result.code).toBe(1);
    expect(alerts.map(a => a.alert)).toEqual(['mdm-unreachable']);
    expect(alerts[0]).toMatchObject({severity: 'critical', service: 'iSaveCloud MDM'});
  });

  it('alerts on a non-200 health response', async () => {
    healthStatus = 503;
    healthBody = {ok: false};
    const result = await run(env());
    expect(result.code).toBe(1);
    expect(alerts.map(a => a.alert)).toEqual(['mdm-unreachable']);
  });

  it('alerts on unhealthy status, expiring credentials and dead letters', async () => {
    healthBody = {ok: false, credentialsOk: false, deadOutbox: 3};
    const result = await run(env());
    expect(result.code).toBe(1);
    expect(alerts.map(a => a.alert).sort()).toEqual(['mdm-dead-outbox', 'mdm-health-failure', 'mdm-provider-credentials']);
    expect(String(alerts.find(a => a.alert === 'mdm-dead-outbox')?.message)).toContain('3');
  });

  it('does not repeat an alert for an unchanged failure, then sends a resolution when it recovers', async () => {
    healthBody = {ok: true, credentialsOk: false, deadOutbox: 0};
    await run(env());
    await run(env());
    expect(alerts.filter(a => a.severity === 'critical')).toHaveLength(1);
    healthBody = {ok: true, credentialsOk: true, deadOutbox: 0};
    const recovered = await run(env());
    expect(recovered.code).toBe(0);
    expect(alerts.map(a => a.severity)).toEqual(['critical', 'resolved']);
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({});
  });

  it('respects MDM_DEAD_OUTBOX_ALERT_LIMIT', async () => {
    healthBody = {ok: true, credentialsOk: true, deadOutbox: 2};
    expect((await run(env({MDM_DEAD_OUTBOX_ALERT_LIMIT: '5'}))).code).toBe(0);
    expect(alerts).toEqual([]);
  });

  it('keeps the authorization header out of its state file', async () => {
    healthBody = {ok: true, credentialsOk: false, deadOutbox: 0};
    await run(env({MDM_HEALTH_AUTHORIZATION: 'Bearer very-secret-value'}));
    expect(existsSync(stateFile)).toBe(true);
    expect(readFileSync(stateFile, 'utf8')).not.toContain('very-secret-value');
  });

  it('fails clearly when MDM_HEALTH_URL is missing', async () => {
    const result = await run({MDM_ALERT_STATE_FILE: stateFile});
    expect(result.code).toBe(1);
    expect(result.out).toContain('MDM_HEALTH_URL is required');
  });
});
