import {CommandLifecycleService} from '../../src/mdm/commands/command-lifecycle.service';
import {MetricsService} from '../../src/ops/metrics.service';

/**
 * The command-result counter must move only after the transaction that changed the row has COMMITTED. These tests drive the real lifecycle
 * service with a scripted transaction so a rollback, a replay, a requeue and an expiry can each be observed without a database.
 */
describe('CommandLifecycleService result metrics', () => {
  const sent = {id: 'c1', commandUuid: 'u1', deviceId: 'd1', tenantId: 't1', commandType: 'DeviceLock', status: 'SENT', recoveryCaseId: null, correlationId: null, expiresAt: new Date(Date.now() + 60_000)};
  let metrics: MetricsService;
  let during: string[];

  const outcomeLine = (text: string, outcome: string) => new RegExp(`isavecloud_mdm_command_results_total\\{platform="ANDROID",command="DeviceLock",outcome="${outcome}"\\} (\\d+)`).exec(text)?.[1];

  function build(opts: {command?: typeof sent | null; rollbackAfter?: boolean; updated?: number} = {}) {
    const command = opts.command === undefined ? sent : opts.command;
    const tx = {
      mdmCommand: {
        findFirst: async () => command,
        findMany: async () => (command ? [command] : []),
        update: async () => undefined,
        updateMany: async () => ({count: opts.updated ?? 1}),
      },
      managedDevice: {findUnique: async () => ({platform: 'ANDROID', legacyDeviceId: null, userId: 'u'}), update: async () => undefined},
      $executeRaw: async () => 1,
    };
    const run = async (_tenant: string | undefined, fn: (t: typeof tx) => Promise<unknown>) => {
      const value = await fn(tx);
      if (opts.rollbackAfter) throw new Error('commit failed; transaction rolled back');
      return value;
    };
    const prisma = {asTenant: (t: string, fn: never) => run(t, fn), asSystem: (fn: never) => run(undefined, fn)};
    const audit = {record: async () => { during.push(await metrics.render()); }};
    const outbox = {enqueue: async () => undefined};
    return new CommandLifecycleService(prisma as never, audit as never, outbox as never, metrics);
  }

  beforeEach(() => {
    metrics = new MetricsService();
    metrics.onModuleInit();
    during = [];
  });

  it('counts an acknowledged result, but only after the transaction has finished', async () => {
    const lifecycle = build();
    expect(await lifecycle.applyResult('t1', 'd1', 'u1', {kind: 'acknowledged'})).toBe(true);
    // While the transaction was still open (the audit write happens inside it), nothing had been counted.
    expect(during.length).toBeGreaterThan(0);
    for (const snapshot of during) expect(outcomeLine(snapshot, 'ACKNOWLEDGED')).toBeUndefined();
    expect(outcomeLine(await metrics.render(), 'ACKNOWLEDGED')).toBe('1');
  });

  it('counts a device error as ERROR', async () => {
    await build().applyResult('t1', 'd1', 'u1', {kind: 'error', errorCode: 'X'});
    expect(outcomeLine(await metrics.render(), 'ERROR')).toBe('1');
  });

  it('does NOT count when the transaction rolls back', async () => {
    const lifecycle = build({rollbackAfter: true});
    await expect(lifecycle.applyResult('t1', 'd1', 'u1', {kind: 'acknowledged'})).rejects.toThrow('rolled back');
    expect(outcomeLine(await metrics.render(), 'ACKNOWLEDGED')).toBeUndefined();
  });

  it('does not count a replayed result, an unknown command or a requeue', async () => {
    expect(await build({command: {...sent, status: 'ACKNOWLEDGED'}}).applyResult('t1', 'd1', 'u1', {kind: 'acknowledged'})).toBe(false);
    expect(await build({command: null}).applyResult('t1', 'd1', 'nope', {kind: 'acknowledged'})).toBe(false);
    expect(await build().applyResult('t1', 'd1', 'u1', {kind: 'not_now'})).toBe(true); // requeued, not finished
    const text = await metrics.render();
    expect(outcomeLine(text, 'ACKNOWLEDGED')).toBeUndefined();
    expect(outcomeLine(text, 'ERROR')).toBeUndefined();
  });

  it('does not count when the guarded update changed no row (another worker finished it first)', async () => {
    await build({updated: 0}).applyResult('t1', 'd1', 'u1', {kind: 'acknowledged'});
    expect(outcomeLine(await metrics.render(), 'ACKNOWLEDGED')).toBeUndefined();
  });

  it('counts expired commands after the sweep commits, and not when the sweep rolls back', async () => {
    const stale = {...sent, status: 'QUEUED', expiresAt: new Date(Date.now() - 1000)};
    expect(await build({command: stale}).expireDue()).toBe(1);
    expect(outcomeLine(await metrics.render(), 'EXPIRED')).toBe('1');
    metrics = new MetricsService();
    metrics.onModuleInit();
    await expect(build({command: stale, rollbackAfter: true}).expireDue()).rejects.toThrow();
    expect(outcomeLine(await metrics.render(), 'EXPIRED')).toBeUndefined();
  });

  it('works without a metrics service (it is optional)', async () => {
    const lifecycle = new CommandLifecycleService({asTenant: async (_t: string, fn: (t: unknown) => unknown) => fn({mdmCommand: {findFirst: async () => null}})} as never, {} as never, {} as never);
    expect(await lifecycle.applyResult('t1', 'd1', 'u1', {kind: 'acknowledged'})).toBe(false);
  });
});
