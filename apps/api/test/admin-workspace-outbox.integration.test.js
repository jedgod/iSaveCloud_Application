'use strict';

const {Pool} = require('pg');
const {createWorker} = require('../src/automation/admin-workspace-outbox-worker');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('admin workspace PostgreSQL outbox leases', () => {
  let adminPool;
  let testPool;
  let schema;

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl});
    schema = `admin_ws_test_${require('crypto').randomBytes(8).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    testPool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`});
    await testPool.query(`
      CREATE TABLE admin_workspace_events(id TEXT PRIMARY KEY,event_type TEXT NOT NULL,source_module TEXT NOT NULL,actor_id TEXT,target_id TEXT,payload JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE admin_workspace_outbox(id TEXT PRIMARY KEY,event_id TEXT NOT NULL UNIQUE REFERENCES admin_workspace_events(id),status TEXT NOT NULL DEFAULT 'PENDING',attempts INTEGER NOT NULL DEFAULT 0,available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),locked_at TIMESTAMPTZ,locked_by TEXT,lease_until TIMESTAMPTZ,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),published_at TIMESTAMPTZ);
      CREATE TABLE admin_workflows(id TEXT PRIMARY KEY,name TEXT NOT NULL,actions JSONB NOT NULL DEFAULT '[]',enabled BOOLEAN NOT NULL DEFAULT FALSE,requires_approval BOOLEAN NOT NULL DEFAULT TRUE);
      CREATE TABLE admin_workflow_runs(id TEXT PRIMARY KEY,workflow_id TEXT NOT NULL REFERENCES admin_workflows(id),status TEXT NOT NULL,trigger_event_id TEXT,requested_by TEXT NOT NULL,approved_by TEXT,execution_result JSONB,error_code TEXT,error_message TEXT,idempotency_key TEXT UNIQUE,attempts INTEGER NOT NULL DEFAULT 0,lease_owner TEXT,lease_until TIMESTAMPTZ,started_at TIMESTAMPTZ,completed_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE admin_workflow_queue(id TEXT PRIMARY KEY,run_id TEXT NOT NULL UNIQUE REFERENCES admin_workflow_runs(id),status TEXT NOT NULL DEFAULT 'PENDING',available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),locked_by TEXT,lease_until TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    `);
  });

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (adminPool && schema) await adminPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    if (adminPool) await adminPool.end();
  });

  beforeEach(async () => {
    await testPool.query('TRUNCATE admin_workflow_queue,admin_workflow_runs,admin_workflows,admin_workspace_outbox,admin_workspace_events CASCADE');
  });

  test('concurrent workers claim one outbox event exactly once', async () => {
    await testPool.query(`INSERT INTO admin_workspace_events(id,event_type,source_module) VALUES('event-1','USER_INVITED','TEST'); INSERT INTO admin_workspace_outbox(id,event_id) VALUES('outbox-1','event-1')`);
    const workers = [createWorker({pool: testPool, workerId: 'worker-a'}), createWorker({pool: testPool, workerId: 'worker-b'})];
    const claims = await Promise.all(workers.map(worker => worker.claimOutboxEvent()));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(new Set(claims.filter(Boolean).map(item => item.leaseOwner)).size).toBe(1);
  });

  test('expired lease can be reclaimed with a different fencing token', async () => {
    await testPool.query(`INSERT INTO admin_workspace_events(id,event_type,source_module) VALUES('event-2','USER_INVITED','TEST'); INSERT INTO admin_workspace_outbox(id,event_id,status,attempts,locked_by,lease_until) VALUES('outbox-2','event-2','PROCESSING',1,'stale-owner',NOW()-INTERVAL '1 minute')`);
    const item = await createWorker({pool: testPool, workerId: 'worker-c'}).claimOutboxEvent();
    expect(item).toMatchObject({id: 'outbox-2', event_id: 'event-2'});
    expect(item.leaseOwner).not.toBe('stale-owner');
    const row = (await testPool.query('SELECT locked_by,attempts FROM admin_workspace_outbox WHERE id=$1', [item.id])).rows[0];
    expect(row.locked_by).toBe(item.leaseOwner);
    expect(row.attempts).toBe(2);
  });
});
