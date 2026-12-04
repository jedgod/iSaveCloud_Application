'use strict';

/**
 * Validation of 20261207_r7_command_results.sql on two disposable PostgreSQL databases:
 *   A: fresh (base R7 migrations, then this one)
 *   B: representative existing R7 records, then this migration; the existing data must be byte-for-byte unchanged.
 * Nothing here touches a shared database. Both databases are created and dropped by the test.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {Pool} = require('pg');
const r7 = require('../src/r7/commands.cjs');
const {verifyChain} = require('../src/r7/audit.cjs');
const {recordCommandResult} = require('../src/r7/command-results.cjs');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;
const migrations = '../db/migrations';
const sqlOf = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const BASE = ['20261124_r7_zero_trust.sql', '20261125_r7_audit_checkpoints.sql'].map(name => sqlOf(`${migrations}/${name}`));
const RESULTS = sqlOf(`${migrations}/20261207_r7_command_results.sql`);
const ROLLBACK = sqlOf('../db/rollback/20261207_r7_command_results.rollback.sql');
const R7_TABLES = ['device_trust', 'risk_events', 'commands', 'command_receipts', 'audit_chain', 'audit_head', 'incidents', 'evidence', 'security_alerts', 'audit_checkpoints'];
const {installAgentLock, enrollAgent, deliveredAgentLock, acknowledgedAgentLock, lockEvidence, legacyLockRow} = require('./helpers/r7-agent-lock');
const hex = () => crypto.randomBytes(32).toString('hex');
const good = (extra = {}) => ({method: 'DevicePolicyManager.lockNow', managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, deviceLockedAfter: true, observedAt: new Date().toISOString(), ...extra});

// CREATE DATABASE and DROP DATABASE each force a PostgreSQL checkpoint. Measured on this machine: 2-14 s each when idle and up to ~60 s under load, so a hook that drops several
// databases cannot fit the 30 s default. The limit is explicit here because the cost is in the database server, not in the code under test.
const DATABASE_OPERATION_MS = 240000;
jest.setTimeout(DATABASE_OPERATION_MS);

suite('R7 command results migration', () => {
  let admin; const created = [];
  const open = async label => {
    const name = `r7_mig_${label}_${crypto.randomBytes(4).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${name}`);
    created.push(name);
    const url = new URL(baseUrl); url.pathname = `/${name}`;
    const pool = new Pool({connectionString: url.toString(), max: 4});
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL)`);
    return pool;
  };
  const snapshot = async pool => {
    const out = {};
    for (const table of R7_TABLES) {
      const row = (await pool.query(`SELECT count(*)::int AS n, md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM r7.${table} t`)).rows[0];
      out[table] = `${row.n}:${row.h}`;
    }
    return out;
  };
  const objects = async pool => (await pool.query(`
    SELECT (SELECT count(*) FROM pg_tables WHERE schemaname='r7' AND tablename='command_results')::int AS tables,
           (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('r7.command_results') AND NOT tgisinternal)::int AS triggers,
           (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='r7' AND p.proname='command_results_append_only')::int AS functions`)).rows[0];
  const addDevice = async (pool, id, owner = 'owner-1') => {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,$1)`, [id, owner]);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified','key-1',NOW(),NOW(),10)`, [id, owner]);
  };
  const enqueue = (pool, deviceId, action, owner = 'owner-1') => r7.enqueue({pool, actor: {id: owner, currentDeviceId: ''}, deviceId, action, requestKey: hex().slice(0, 32), stepUp: undefined, payload: {}});
  /** An enrolled agent-reported Device Owner phone (needs installAgentLock first). */
  const agentPhone = async (pool, appId, id, owner = 'owner-1') => {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,$1)`, [id, owner]);
    return enrollAgent(pool, {deviceId: id, ownerId: owner, appId});
  };
  const ack = (pool, deviceId, commandId, outcome = 'executed', resultCode = null) => r7.acknowledge({pool, deviceId, commandId, receiptHash: hex(), outcome, resultCode, verifiedKeyId: 'key-1'});

  beforeAll(() => { admin = new Pool({connectionString: baseUrl, max: 1}); });
  afterAll(async () => {
    for (const name of created) await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  test('A. a fresh database accepts the migration, and applying it again changes nothing', async () => {
    const pool = await open('fresh');
    try {
      for (const sql of BASE) await pool.query(sql);
      expect(await objects(pool)).toEqual({tables: 0, triggers: 0, functions: 0});
      await pool.query(RESULTS);
      expect(await objects(pool)).toEqual({tables: 1, triggers: 2, functions: 1});
      await pool.query(RESULTS);
      await pool.query(RESULTS);
      expect(await objects(pool)).toEqual({tables: 1, triggers: 2, functions: 1});
    } finally { await pool.end(); }
  });

  test('B. representative existing R7 records are untouched, and the new table behaves as designed', async () => {
    const pool = await open('records');
    try {
      for (const sql of BASE) await pool.query(sql);
      for (const id of ['d-pending', 'd-leased', 'd-acked', 'd-failed', 'd-expired', 'd-loc', 'd-lock', 'd-early']) await addDevice(pool, id);
      await pool.query(`INSERT INTO r7.risk_events(id,owner_id,device_id,event_type,score,signals) VALUES(gen_random_uuid(),'owner-1','d-acked','TAMPER',70,'{"a":1}')`);
      await pool.query(`INSERT INTO r7.incidents(id,owner_id,device_id,severity,category) VALUES(gen_random_uuid(),'owner-1','d-acked','high','DEVICE_RISK')`);
      const incident = (await pool.query('SELECT id FROM r7.incidents LIMIT 1')).rows[0].id;
      await pool.query(`INSERT INTO r7.security_alerts(id,owner_id,incident_id,severity,title) VALUES(gen_random_uuid(),'owner-1',$1,'high','Risky device')`, [incident]);
      await pool.query(`INSERT INTO r7.evidence(id,owner_id,incident_id,object_ref,sha256,classification) VALUES(gen_random_uuid(),'owner-1',$1,'vault:one',$2,'evidence')`, [incident, hex()]);
      // Existing commands in every state R7 can leave them in. The LOCK_DEVICE rows are written as R7 stored them before Tenant MDM took over
      // device locks: R7 can no longer create them, but a database being migrated may still hold them.
      await enqueue(pool, 'd-pending', 'REQUEST_LOCATION');
      const leased = await enqueue(pool, 'd-leased', 'REQUEST_LOCATION'); await r7.pull({pool, deviceId: 'd-leased'});
      const acked = await enqueue(pool, 'd-acked', 'REQUEST_LOCATION'); await r7.pull({pool, deviceId: 'd-acked'}); await ack(pool, 'd-acked', acked.id);
      const failed = await legacyLockRow(pool, {deviceId: 'd-failed', ownerId: 'owner-1', state: 'failed'});
      const expired = await legacyLockRow(pool, {deviceId: 'd-expired', ownerId: 'owner-1', state: 'expired'});
      const lockAcked = await legacyLockRow(pool, {deviceId: 'd-lock', ownerId: 'owner-1', state: 'acknowledged'});
      await legacyLockRow(pool, {deviceId: 'd-early', ownerId: 'owner-1', state: 'acknowledged'});
      const states = (await pool.query('SELECT state, count(*)::int AS n FROM r7.commands GROUP BY state ORDER BY state')).rows;
      expect(states).toEqual([{state: 'acknowledged', n: 3}, {state: 'expired', n: 1}, {state: 'failed', n: 1}, {state: 'leased', n: 1}, {state: 'pending', n: 1}]);
      expect(await verifyChain(pool)).toMatchObject({ok: true});

      const before = await snapshot(pool);
      const chainBefore = (await pool.query('SELECT md5(string_agg(entry_hash, \'|\' ORDER BY id)) AS h, count(*)::int AS n FROM r7.audit_chain')).rows[0];
      await pool.query(RESULTS);
      expect(await snapshot(pool)).toEqual(before);                               // every existing row is byte-for-byte unchanged
      expect(await verifyChain(pool)).toMatchObject({ok: true});                   // the audit chain still verifies
      expect(await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).toMatchObject({rows: [{n: 0}]});
      // Existing acknowledgements are still readable and valid.
      expect((await pool.query(`SELECT c.state, r.verified_key_id FROM r7.commands c JOIN r7.command_receipts r ON r.command_id=c.id WHERE c.id=$1`, [acked.id])).rows[0]).toEqual({state: 'acknowledged', verified_key_id: 'key-1'});
      // The recorded receipt still wins: a different receipt for the same command is still refused.
      await expect(ack(pool, 'd-acked', acked.id)).rejects.toMatchObject({code: 'RECEIPT_CONFLICT'});

      // Old R7 lock rows stay with Tenant MDM: no evidence is recorded for them, whatever their state. Other actions take no lock evidence.
      for (const [device, command, code] of [['d-lock', lockAcked, 'MDM_COMMAND_REQUIRED'], ['d-failed', failed, 'MDM_COMMAND_REQUIRED'], ['d-expired', expired, 'MDM_COMMAND_REQUIRED'],
        ['d-leased', leased.id, 'RESULT_NOT_APPLICABLE'], ['d-acked', acked.id, 'RESULT_NOT_APPLICABLE']]) {
        await expect(recordCommandResult({pool, deviceId: device, commandId: command, evidence: good(), verifiedKeyId: 'key-1'})).rejects.toMatchObject({code});
      }
      expect((await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n).toBe(0);

      // New results: accepted only for an acknowledged agent-reported Device Owner lock (its own migrations come after this one).
      const appId = await installAgentLock(pool);
      const okKey = await agentPhone(pool, appId, 'd-agent');
      const earlyKey = await agentPhone(pool, appId, 'd-early-agent');
      const ok = await acknowledgedAgentLock(pool, {deviceId: 'd-agent', ownerId: 'owner-1', keyId: okKey});
      const evidence = lockEvidence({commandId: ok.command.id, nonce: ok.nonce});
      expect(await recordCommandResult({pool, deviceId: 'd-agent', commandId: ok.command.id, evidence, verifiedKeyId: okKey})).toMatchObject({outcome: 'verified', duplicate: false});
      expect(await recordCommandResult({pool, deviceId: 'd-agent', commandId: ok.command.id, evidence, verifiedKeyId: okKey})).toMatchObject({outcome: 'verified', duplicate: true});
      expect((await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n).toBe(1);
      await expect(recordCommandResult({pool, deviceId: 'd-agent', commandId: ok.command.id, evidence: {...evidence, deviceLockedAfter: false}, verifiedKeyId: okKey})).rejects.toMatchObject({code: 'RESULT_CONFLICT'});
      const notAcked = await deliveredAgentLock(pool, {deviceId: 'd-agent', ownerId: 'owner-1', keyId: okKey});
      await expect(recordCommandResult({pool, deviceId: 'd-agent', commandId: notAcked.command.id, evidence: lockEvidence({commandId: notAcked.command.id, nonce: notAcked.nonce}), verifiedKeyId: okKey})).rejects.toMatchObject({code: 'COMMAND_NOT_ACKNOWLEDGED'});
      await expect(recordCommandResult({pool, deviceId: 'd-pending', commandId: ok.command.id, evidence, verifiedKeyId: okKey})).rejects.toMatchObject({code: 'NOT_FOUND'});
      const early = await acknowledgedAgentLock(pool, {deviceId: 'd-early-agent', ownerId: 'owner-1', keyId: earlyKey});
      const bound = {commandId: early.command.id, nonce: early.nonce};
      await expect(recordCommandResult({pool, deviceId: 'd-early-agent', commandId: early.command.id, evidence: lockEvidence(bound), verifiedKeyId: ''})).rejects.toMatchObject({code: 'ATTESTATION_REQUIRED'});
      // Incomplete evidence is rejected; evidence from before the acknowledgement is stored as unverified, with the reason.
      const incomplete = lockEvidence(bound); delete incomplete.deviceSecure;
      await expect(recordCommandResult({pool, deviceId: 'd-early-agent', commandId: early.command.id, evidence: incomplete, verifiedKeyId: earlyKey})).rejects.toMatchObject({code: 'BAD_EVIDENCE'});
      const stale = await recordCommandResult({pool, deviceId: 'd-early-agent', commandId: early.command.id, evidence: lockEvidence(bound, {observedAt: new Date(Date.now() - 100_000).toISOString()}), verifiedKeyId: earlyKey});
      expect(stale).toMatchObject({outcome: 'not_verified'});
      expect(stale.reasons.join(' ')).toMatch(/before the command was acknowledged/);

      // Trigger behavior.
      await expect(pool.query(`UPDATE r7.command_results SET outcome='verified'`)).rejects.toThrow(/append-only/);
      await expect(pool.query(`DELETE FROM r7.command_results WHERE command_id=$1`, [ok.command.id])).rejects.toThrow(/append-only/);
      await expect(pool.query('TRUNCATE r7.command_results')).rejects.toThrow(/append-only/);
      expect((await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n).toBe(2);
      // The audit chain gained entries for the new results and still verifies; the old entries are a prefix that never changed.
      expect(await verifyChain(pool)).toMatchObject({ok: true});
      const chainAfter = (await pool.query('SELECT md5(string_agg(entry_hash, \'|\' ORDER BY id)) AS h FROM (SELECT entry_hash, id FROM r7.audit_chain ORDER BY id LIMIT $1) t', [chainBefore.n])).rows[0];
      expect(chainAfter.h).toBe(chainBefore.h);

      // Removing a device (account deletion) still works: the evidence goes with its command, through the foreign-key cascade only.
      await pool.query(`DELETE FROM devices WHERE id='d-early-agent'`);
      expect((await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n).toBe(1);
      expect((await pool.query(`SELECT count(*)::int AS n FROM r7.commands WHERE device_id='d-early-agent'`)).rows[0].n).toBe(0);
    } finally { await pool.end(); }
  });

  test('C. the rollback procedure refuses to destroy evidence without approval, keeps every existing record, and the migration can be applied again', async () => {
    const pool = await open('rollback');
    try {
      for (const sql of BASE) await pool.query(sql);
      await pool.query(RESULTS);
      const appId = await installAgentLock(pool);
      const keyId = await agentPhone(pool, appId, 'd-1');
      const {command, nonce} = await acknowledgedAgentLock(pool, {deviceId: 'd-1', ownerId: 'owner-1', keyId});
      const base = await snapshot(pool);
      // With no evidence, rollback needs no approval.
      await pool.query(ROLLBACK);
      expect(await objects(pool)).toEqual({tables: 0, triggers: 0, functions: 0});
      expect(await snapshot(pool)).toEqual(base);
      await pool.query(RESULTS);
      await recordCommandResult({pool, deviceId: 'd-1', commandId: command.id, evidence: lockEvidence({commandId: command.id, nonce}), verifiedKeyId: keyId});
      // With evidence, it is refused until the operator releases the guard in the same session, after exporting.
      await expect(pool.query(ROLLBACK)).rejects.toThrow(/holds evidence/);
      expect((await pool.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n).toBe(1);
      const client = await pool.connect();
      try {
        const exported = (await client.query('SELECT count(*)::int AS n FROM r7.command_results')).rows[0].n;
        await client.query(`SET r7.allow_evidence_loss = 'yes'`);
        await client.query(ROLLBACK);
        expect(exported).toBe(1);
      } finally { client.release(); }
      expect(await objects(pool)).toEqual({tables: 0, triggers: 0, functions: 0});
      expect((await snapshot(pool))['commands']).toBe(base['commands']);
      expect((await snapshot(pool))['command_receipts']).toBe(base['command_receipts']);
      expect(await verifyChain(pool)).toMatchObject({ok: true});
    } finally { await pool.end(); }
  });
});
