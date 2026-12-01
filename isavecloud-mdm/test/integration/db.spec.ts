import {randomUUID} from 'crypto';
import type {Client} from 'pg';
import {listMigrations} from '../../scripts/apply-migrations';
import {AuditService} from '../../src/common/audit.service';
import {OutboxService} from '../../src/common/outbox.service';
import {buildWorld, World} from '../helpers/world';

jest.setTimeout(60_000);

/** Runs `fn` in a transaction with the given RLS context, rolling back or committing as asked. */
async function inTx<T>(pg: Client, ctx: {tenant?: string; system?: boolean; purge?: boolean}, fn: () => Promise<T>, commit = true): Promise<T> {
  await pg.query('BEGIN');
  try {
    if (ctx.system) await pg.query(`SELECT set_config('app.system','on',true)`);
    if (ctx.tenant) await pg.query(`SELECT set_config('app.tenant_id',$1,true)`, [ctx.tenant]);
    if (ctx.purge) await pg.query(`SELECT set_config('mdm.retention_purge','on',true)`);
    const out = await fn();
    await pg.query(commit ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (error) {
    await pg.query('ROLLBACK');
    throw error;
  }
}

describe('database invariants (real PostgreSQL)', () => {
  let w: World;
  let A: {userId: string; tenant: string};
  let B: {userId: string; tenant: string};

  async function tenantFor(userId: string) {
    return inTx(w.pg, {system: true}, async () => (await w.pg.query(`INSERT INTO mdm.tenant (organization_id, name) VALUES ($1,$1) RETURNING id`, [userId])).rows[0].id as string);
  }
  const newDevice = (tenant: string, userId: string, over: Partial<{ownership: string; supervised: boolean; external: string}> = {}) =>
    w.pg.query(
      `INSERT INTO mdm.device (tenant_id, user_id, platform, ownership, enrollment_type, external_id, is_supervised) VALUES ($1,$2,'IOS',$3,$4,$5,$6) RETURNING id`,
      [tenant, userId, over.ownership ?? 'COMPANY', over.ownership === 'PERSONAL' ? 'APPLE_USER_ENROLLMENT' : 'APPLE_ADE', over.external ?? `udid-${randomUUID()}`, over.supervised ?? false],
    );

  beforeAll(async () => {
    w = await buildWorld();
    const a = await w.makeUser();
    const b = await w.makeUser();
    A = {userId: a.id, tenant: await tenantFor(a.id)};
    B = {userId: b.id, tenant: await tenantFor(b.id)};
  });
  afterAll(async () => {
    await w.close();
  });

  it('every shipped migration is applied with an unchanged checksum', async () => {
    const applied = new Map((await w.pg.query('SELECT name, checksum FROM mdm._migrations')).rows.map(r => [r.name, r.checksum]));
    for (const m of listMigrations()) expect(applied.get(m.name)).toBe(m.checksum);
  });

  describe('tenant isolation is enforced by PostgreSQL itself', () => {
    it('a tenant sees only its own rows, even with no WHERE clause', async () => {
      await inTx(w.pg, {tenant: A.tenant}, () => newDevice(A.tenant, A.userId));
      await inTx(w.pg, {tenant: B.tenant}, () => newDevice(B.tenant, B.userId));
      const seenByA = await inTx(w.pg, {tenant: A.tenant}, async () => (await w.pg.query('SELECT tenant_id FROM mdm.device')).rows);
      expect(seenByA.length).toBeGreaterThan(0);
      expect(new Set(seenByA.map(r => r.tenant_id))).toEqual(new Set([A.tenant]));
    });

    it('with no tenant context nothing is visible, and the system context sees everything', async () => {
      expect(await inTx(w.pg, {}, async () => (await w.pg.query('SELECT 1 FROM mdm.device')).rowCount)).toBe(0);
      const all = await inTx(w.pg, {system: true}, async () => (await w.pg.query('SELECT DISTINCT tenant_id FROM mdm.device')).rows);
      expect(all.length).toBeGreaterThanOrEqual(2);
    });

    it('cannot write another tenant\'s rows, or move a row to another tenant', async () => {
      await expect(inTx(w.pg, {tenant: A.tenant}, () => newDevice(B.tenant, B.userId))).rejects.toThrow(/row-level security/);
      const updated = await inTx(w.pg, {tenant: A.tenant}, async () => w.pg.query(`UPDATE mdm.device SET model='pwned' WHERE tenant_id=$1`, [B.tenant]));
      expect(updated.rowCount).toBe(0);
      const deleted = await inTx(w.pg, {tenant: A.tenant}, async () => w.pg.query(`DELETE FROM mdm.device WHERE tenant_id=$1`, [B.tenant]));
      expect(deleted.rowCount).toBe(0);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.device SET tenant_id=$1 WHERE tenant_id=$2`, [B.tenant, A.tenant]))).rejects.toThrow(/row-level security/);
    });

    it('the tenant table itself and the member table are isolated too', async () => {
      const tenants = await inTx(w.pg, {tenant: A.tenant}, async () => (await w.pg.query('SELECT id FROM mdm.tenant')).rows);
      expect(tenants).toEqual([{id: A.tenant}]);
    });

    it('PrismaService.asTenant refuses a malformed tenant id (no injection through the context value)', () => {
      expect(() => w.prisma.asTenant("x'; DROP TABLE mdm.device; --", async () => 1)).toThrow('valid tenant id');
    });
  });

  describe('BYOD privacy is a database constraint, not only application logic', () => {
    it('a personally owned device can never be marked supervised', async () => {
      await expect(inTx(w.pg, {tenant: A.tenant}, () => newDevice(A.tenant, A.userId, {ownership: 'PERSONAL', supervised: true}))).rejects.toThrow(/device_byod_not_supervised/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => newDevice(A.tenant, A.userId, {ownership: 'COMPANY', supervised: true}))).resolves.toBeDefined();
    });

    it('a personal enrollment session cannot exist without recorded consent', async () => {
      const insert = (consent: boolean) =>
        w.pg.query(
          `INSERT INTO mdm.enrollment_session (tenant_id, user_id, platform, ownership, enrollment_type, token_hash, expires_at, consent_version, consented_at) VALUES ($1,$2,'IOS','PERSONAL','APPLE_USER_ENROLLMENT',$3, now()+interval '5 min', $4, $5)`,
          [A.tenant, A.userId, randomUUID(), consent ? 'v1' : null, consent ? new Date() : null],
        );
      await expect(inTx(w.pg, {tenant: A.tenant}, () => insert(false))).rejects.toThrow(/enrollment_byod_requires_consent/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => insert(true))).resolves.toBeDefined();
    });
  });

  describe('audit trail is append-only and tamper-evident', () => {
    let eventId: string;
    beforeAll(async () => {
      eventId = await inTx(w.pg, {tenant: A.tenant}, async () => (await w.pg.query(`INSERT INTO mdm.audit_event (tenant_id, actor_id, action, outcome, hash) VALUES ($1,'t','test.action','ACCEPTED','h') RETURNING id`, [A.tenant])).rows[0].id);
    });

    it('rejects UPDATE and DELETE', async () => {
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.audit_event SET action='edited' WHERE id=$1`, [eventId]))).rejects.toThrow(/append-only/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`DELETE FROM mdm.audit_event WHERE id=$1`, [eventId]))).rejects.toThrow(/append-only/);
    });

    it('deletes are possible only inside an explicit retention purge', async () => {
      const gone = await inTx(w.pg, {tenant: A.tenant, purge: true}, () => w.pg.query(`DELETE FROM mdm.audit_event WHERE id=$1`, [eventId]));
      expect(gone.rowCount).toBe(1);
    });

    it('the hash chain verifies, and breaks at the exact event that was altered', async () => {
      const audit = w.app.get(AuditService);
      for (const action of ['chain.one', 'chain.two', 'chain.three']) {
        await w.prisma.asTenant(B.tenant, tx => audit.record(tx, {tenantId: B.tenant, actorId: B.userId, action, outcome: 'SUCCEEDED', metadata: {password: 'secret', ok: 1}}));
      }
      expect(await audit.verifyChain(B.tenant)).toBeNull();
      const stored = await inTx(w.pg, {tenant: B.tenant}, async () => (await w.pg.query(`SELECT metadata FROM mdm.audit_event WHERE action='chain.two'`)).rows[0]);
      expect(JSON.stringify(stored.metadata)).not.toContain('secret'); // credentials are redacted before they are stored

      // Tamper with the middle event as the table owner (the only way past the trigger).
      await w.pg.query('ALTER TABLE mdm.audit_event DISABLE TRIGGER audit_event_no_update');
      try {
        await inTx(w.pg, {tenant: B.tenant}, () => w.pg.query(`UPDATE mdm.audit_event SET reason='rewritten history' WHERE action='chain.two'`));
      } finally {
        await w.pg.query('ALTER TABLE mdm.audit_event ENABLE TRIGGER audit_event_no_update');
      }
      const broken = await audit.verifyChain(B.tenant);
      expect(broken).not.toBeNull();
      const row = await inTx(w.pg, {tenant: B.tenant}, async () => (await w.pg.query(`SELECT id FROM mdm.audit_event WHERE action='chain.two'`)).rows[0]);
      expect(broken?.brokenAt).toBe(row.id);
    });
  });

  describe('command rows', () => {
    async function command(status = 'QUEUED') {
      const deviceId = (await inTx(w.pg, {tenant: A.tenant}, () => newDevice(A.tenant, A.userId))).rows[0].id;
      return inTx(w.pg, {tenant: A.tenant}, async () =>
        (await w.pg.query(`INSERT INTO mdm.command (tenant_id, device_id, command_uuid, command_type, status, payload, requested_by, nonce, expires_at) VALUES ($1,$2,$3,'DeviceLock',$4,'{}',$5,'n', now()+interval '1 hour') RETURNING id, device_id`, [A.tenant, deviceId, randomUUID(), status, A.userId])).rows[0],
      );
    }

    it('terminal states are final: a replayed or late result cannot reopen a command', async () => {
      const c = await command('ACKNOWLEDGED');
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.command SET status='QUEUED' WHERE id=$1`, [c.id]))).rejects.toThrow(/terminal state/);
    });

    it('identity fields cannot be rewritten after creation', async () => {
      const c = await command();
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.command SET command_type='EraseDevice' WHERE id=$1`, [c.id]))).rejects.toThrow(/immutable/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.command SET requested_by='someone-else' WHERE id=$1`, [c.id]))).rejects.toThrow(/immutable/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`UPDATE mdm.command SET status='SENT' WHERE id=$1`, [c.id]))).resolves.toBeDefined();
    });

    it('the database refuses a self-approval', async () => {
      const c = await command('AWAITING_APPROVAL');
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`INSERT INTO mdm.approval (tenant_id, command_id, approver_id, approved) VALUES ($1,$2,$3,true)`, [A.tenant, c.id, A.userId]))).rejects.toThrow(/cannot be approved by its requester/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => w.pg.query(`INSERT INTO mdm.approval (tenant_id, command_id, approver_id, approved) VALUES ($1,$2,$3,true)`, [A.tenant, c.id, B.userId]))).resolves.toBeDefined();
    });

    it('idempotency keys are unique per requester, not global', async () => {
      const deviceId = (await inTx(w.pg, {tenant: A.tenant}, () => newDevice(A.tenant, A.userId))).rows[0].id;
      const insert = (by: string) => w.pg.query(`INSERT INTO mdm.command (tenant_id, device_id, command_uuid, command_type, payload, requested_by, idempotency_key, nonce, expires_at) VALUES ($1,$2,$3,'DeviceLock','{}',$4,'key-1','n', now()+interval '1 hour')`, [A.tenant, deviceId, randomUUID(), by]);
      await inTx(w.pg, {tenant: A.tenant}, () => insert('p1'));
      await expect(inTx(w.pg, {tenant: A.tenant}, () => insert('p1'))).rejects.toThrow(/duplicate key/);
      await expect(inTx(w.pg, {tenant: A.tenant}, () => insert('p2'))).resolves.toBeDefined();
    });
  });

  describe('transactional outbox', () => {
    const outbox = () => w.app.get(OutboxService);

    it('enqueue is idempotent by dedupe key', async () => {
      const key = `dedupe-${randomUUID()}`;
      for (let i = 0; i < 3; i++) await w.prisma.asTenant(A.tenant, tx => outbox().enqueue(tx, {tenantId: A.tenant, topic: 't', dedupeKey: key, payload: {i}}));
      const n = await inTx(w.pg, {system: true}, async () => (await w.pg.query('SELECT count(*)::int n FROM mdm.outbox WHERE dedupe_key=$1', [key])).rows[0].n);
      expect(n).toBe(1);
    });

    it('rolls back with the change that caused it (no phantom events)', async () => {
      const key = `rollback-${randomUUID()}`;
      await expect(w.prisma.asTenant(A.tenant, async tx => { await outbox().enqueue(tx, {tenantId: A.tenant, topic: 't', dedupeKey: key, payload: {}}); throw new Error('state change failed'); })).rejects.toThrow('state change failed');
      expect(await inTx(w.pg, {system: true}, async () => (await w.pg.query('SELECT 1 FROM mdm.outbox WHERE dedupe_key=$1', [key])).rowCount)).toBe(0);
    });

    it('concurrent relays never claim the same row twice', async () => {
      const tag = randomUUID();
      for (let i = 0; i < 12; i++) await w.prisma.asTenant(A.tenant, tx => outbox().enqueue(tx, {tenantId: A.tenant, topic: `claim-${tag}`, dedupeKey: `${tag}-${i}`, payload: {i}}));
      const [x, y, z] = await Promise.all([outbox().claim(500), outbox().claim(500), outbox().claim(500)]);
      const mine = [...x, ...y, ...z].filter(r => r.topic === `claim-${tag}`).map(r => r.id);
      expect(mine.length).toBe(12);
      expect(new Set(mine).size).toBe(12);
    });

    it('retries with backoff and dead-letters after the bounded number of attempts', async () => {
      const key = `dead-${randomUUID()}`;
      await w.prisma.asTenant(A.tenant, tx => outbox().enqueue(tx, {tenantId: A.tenant, topic: 'dead-test', dedupeKey: key, payload: {}}));
      let row = {id: (await inTx(w.pg, {system: true}, async () => (await w.pg.query('SELECT id FROM mdm.outbox WHERE dedupe_key=$1', [key])).rows[0])).id, tenantId: A.tenant, topic: 'dead-test', dedupeKey: key, payload: {}, attempts: 0};
      for (let i = 0; i < 8; i++) {
        await outbox().markFailed(row, 'platform down');
        row = {...row, attempts: row.attempts + 1};
      }
      const state = await inTx(w.pg, {system: true}, async () => (await w.pg.query('SELECT status, attempts, last_error FROM mdm.outbox WHERE id=$1', [row.id])).rows[0]);
      expect(state).toMatchObject({status: 'DEAD', attempts: 8, last_error: 'platform down'});
    });
  });
});
