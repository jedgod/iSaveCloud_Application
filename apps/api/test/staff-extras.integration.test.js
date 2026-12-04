// Staff User Mgt extras (src/routes/staff-extras.js), exercised through the real operations router against an isolated
// schema in the dedicated test database. Same harness as staff-center.integration.test.js.
const {Pool} = require('pg');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {createOperationsRouter} = require('../src/routes/operations');
const {pool: appPool} = require('../src/db');
const {localHour} = require('../src/routes/staff-extras');

const namespace = `staff_extras_test_${crypto.randomBytes(6).toString('hex')}`;
let db, root, app;
const call = (method, path, role = 'ADMIN', id = 'admin') =>
  request(app)[method](`/operations/${path}`).set('x-role', role).set('x-user', id);
const customerCall = (method, path, id = 'cust1') => request(app)[method](path).set('x-role', 'USER').set('x-user', id);

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes('test')) throw new Error('Dedicated test database is required.');
  root = new Pool({connectionString: process.env.DATABASE_URL});
  await root.query(`CREATE SCHEMA ${namespace}`);
  db = new Pool({connectionString: process.env.DATABASE_URL, options: `-c search_path=${namespace}`});
  await db.query(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,full_name TEXT,name TEXT,role TEXT,plan_id TEXT,account_deleted_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW());
  CREATE TABLE plans(id TEXT PRIMARY KEY,tier TEXT,name TEXT,storage_gb NUMERIC);
  INSERT INTO plans VALUES('free','FREE','Free',3);
  INSERT INTO users(id,email,full_name,role,plan_id) VALUES
    ('admin','admin@example.invalid','Ada Admin','ADMIN','free'),
    ('admin2','admin2@example.invalid','Bo Admin','ADMIN','free'),
    ('root','root@example.invalid','Root','SUPER_ADMIN','free'),
    ('staff','staff@example.invalid','Sam Staff','STAFF','free'),
    ('staff2','staff2@example.invalid','Tia Staff','STAFF','free'),
    ('cust1','alice.cooper@example.invalid','Alice Cooper','USER','free'),
    ('cust2','bob@example.invalid','Bob Stranger','USER','free');
  ALTER TABLE users ADD COLUMN operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
  UPDATE users SET operations_permissions='["billing"]'::jsonb WHERE id IN ('staff','staff2');
  CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,"userId" TEXT,revoked_at TIMESTAMP,expires_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW(),last_used_at TIMESTAMP,
    mfa_verified_at TIMESTAMP,user_agent TEXT,ip_address TEXT);
  INSERT INTO auth_sessions(id,"userId",expires_at,last_used_at,created_at,user_agent,ip_address) VALUES
    ('s1','staff',NOW()+INTERVAL '1 day',NOW(),NOW()-INTERVAL '30 days','Firefox','10.0.0.1'),
    ('s2','staff2',NOW()+INTERVAL '1 day',NOW(),NOW()-INTERVAL '30 days','Chrome','10.0.0.2'),
    ('s3','staff2',NOW()+INTERVAL '1 day',NOW(),NOW()-INTERVAL '1 hour','Strange Browser','203.0.113.9'),
    ('c1','cust1',NOW()+INTERVAL '1 day',NOW(),NOW(),'Safari','10.0.0.3');
  CREATE TABLE user_mfa_settings(user_id TEXT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT false);
  INSERT INTO user_mfa_settings VALUES('staff',true);
  CREATE TABLE support_tickets(id TEXT PRIMARY KEY,user_id TEXT,subject TEXT,message TEXT,priority TEXT,status TEXT,created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT NOW());`);
  app = express();
  app.use(express.json());
  app.use(createOperationsRouter(db, (req, _res, next) => {
    const id = req.headers['x-user'] || 'staff';
    req.user = {id, email: `${id}@example.invalid`, name: id, full_name: id, role: req.headers['x-role'] || 'STAFF'};
    req.auth = {userId: id, sessionId: 'current'};
    next();
  }));
  expect((await call('get', 'staff-center/settings')).status).toBe(200); // creates the schema
  await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status,assignee_id,created_at,resolved_at) VALUES
    ('t1','cust1','Cannot sync','x','high','resolved','staff',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day'),
    ('t2','cust1','Billing question','x','normal','open','staff',NOW()-INTERVAL '1 day',NULL),
    ('t3','cust2','Other person','x','normal','open','staff2',NOW()-INTERVAL '1 day',NULL)`);
});

afterAll(async () => {
  if (db) await db.end();
  if (root) {
    await root.query(`DROP SCHEMA ${namespace} CASCADE`);
    await root.end();
  }
  await appPool.end();
});

describe('customers: ratings, my customers, notes', () => {
  test('a customer rates only their own solved request; the rating is credited to the assignee', async () => {
    expect((await customerCall('post', '/support/tickets/t2/rating').send({rating: 1})).status).toBe(409); // not solved yet
    expect((await customerCall('post', '/support/tickets/t3/rating').send({rating: 1})).status).toBe(404); // not theirs
    expect((await customerCall('post', '/support/tickets/t1/rating').send({rating: 5})).status).toBe(400);
    const rated = await customerCall('post', '/support/tickets/t1/rating').send({rating: 1, comment: 'Quick and kind'});
    expect(rated.status).toBe(200);
    expect((await customerCall('get', '/support/ticket-ratings').expect(200)).body.ratings).toEqual([{ticketId: 't1', rating: 1, comment: 'Quick and kind'}]);
    expect((await db.query(`SELECT staff_id FROM operations_ticket_ratings WHERE ticket_id='t1'`)).rows[0].staff_id).toBe('staff');
  });

  test('my customers lists only customers from the caller’s tickets, masked, with satisfaction', async () => {
    const mine = await call('get', 'my-customers', 'STAFF', 'staff');
    expect(mine.status).toBe(200);
    expect(mine.body.customers).toHaveLength(1);
    expect(mine.body.customers[0]).toMatchObject({id: 'cust1', name: 'Alice C.', tickets: 2, open: 1, rating: {up: 1, down: 0}});
    expect(mine.body.customers[0].email).not.toContain('alice.cooper');
    expect(JSON.stringify(mine.body)).not.toContain('Bob');
    // A ticket a staff member opened themselves never makes a staff account a "customer".
    await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status,assignee_id) VALUES('self1','staff','My own test','x','normal','open','staff')`);
    const again = await call('get', 'my-customers', 'STAFF', 'staff');
    expect(again.body.customers.map(row => row.id)).toEqual(['cust1']);
    await db.query(`DELETE FROM support_tickets WHERE id='self1'`);
    expect(mine.body.satisfaction).toMatchObject({up: 1, down: 0, percent: 100});
  });

  test('notes need a working relationship with the customer; only the author or an admin removes one', async () => {
    expect((await call('get', 'customer-notes/cust2', 'STAFF', 'staff')).status).toBe(403);
    expect((await call('get', 'customer-notes/staff2', 'STAFF', 'staff')).status).toBe(404); // never staff accounts
    const added = await call('post', 'customer-notes/cust1', 'STAFF', 'staff').send({body: 'Prefers email', pinned: true});
    expect(added.status).toBe(201);
    const list = await call('get', 'customer-notes/cust1', 'STAFF', 'staff');
    expect(list.body.notes).toHaveLength(1);
    expect(list.body.notes[0]).toMatchObject({body: 'Prefers email', pinned: true, mine: true});
    // A verified lookup grants staff2 access for its lifetime.
    expect((await call('get', 'customer-notes/cust1', 'STAFF', 'staff2')).status).toBe(403);
    await db.query(`INSERT INTO operations_lookup_grants(id,staff_id,user_id,method,expires_at) VALUES('g1','staff2','cust1','email_code',NOW()+INTERVAL '10 minutes')`);
    expect((await call('get', 'customer-notes/cust1', 'STAFF', 'staff2')).status).toBe(200);
    expect((await call('delete', `customer-notes/note/${added.body.note.id}`, 'STAFF', 'staff2')).status).toBe(403);
    expect((await call('delete', `customer-notes/note/${added.body.note.id}`)).status).toBe(200);
  });
});

describe('supervised customer actions', () => {
  test('staff request, another administrator approves, and the action is carried out', async () => {
    expect((await call('post', 'customer-requests', 'STAFF', 'staff').send({customerId: 'cust2', kind: 'suspend', reason: 'x'})).status).toBe(403);
    expect((await call('post', 'customer-requests', 'STAFF', 'staff').send({customerId: 'cust1', kind: 'lock_device', reason: 'x'})).status).toBe(400);
    const made = await call('post', 'customer-requests', 'STAFF', 'staff').send({customerId: 'cust1', kind: 'sign_out_all', reason: 'Lost phone', ticketRef: 't2'});
    expect(made.status).toBe(201);
    expect((await call('post', 'customer-requests', 'STAFF', 'staff').send({customerId: 'cust1', kind: 'sign_out_all', reason: 'again'})).status).toBe(409);
    expect((await call('get', 'customer-requests', 'STAFF', 'staff')).body.requests).toHaveLength(1);
    expect((await call('get', 'customer-requests?scope=all', 'STAFF', 'staff')).status).toBe(403);
    expect((await call('post', `customer-requests/${made.body.request.id}/decision`, 'STAFF', 'staff').send({decision: 'APPROVED'})).status).toBe(403);
    const decided = await call('post', `customer-requests/${made.body.request.id}/decision`).send({decision: 'APPROVED'});
    expect(decided.status).toBe(200);
    expect(decided.body.request).toMatchObject({status: 'APPROVED', result: 'Signed out of 1 session.'});
    expect((await db.query(`SELECT revoked_at FROM auth_sessions WHERE id='c1'`)).rows[0].revoked_at).not.toBeNull();
    expect((await call('post', `customer-requests/${made.body.request.id}/decision`).send({decision: 'REJECTED'})).status).toBe(409);
  });

  test('an administrator cannot approve their own request', async () => {
    const made = await call('post', 'customer-requests').send({customerId: 'cust1', kind: 'suspend', reason: 'Fraud report'});
    expect(made.status).toBe(201);
    expect((await call('post', `customer-requests/${made.body.request.id}/decision`).send({decision: 'APPROVED'})).status).toBe(403);
    expect((await call('post', `customer-requests/${made.body.request.id}/decision`, 'ADMIN', 'admin2').send({decision: 'REJECTED', note: 'Not enough evidence'})).status).toBe(200);
    expect((await db.query(`SELECT operations_suspended FROM users WHERE id='cust1'`)).rows[0].operations_suspended).toBe(false);
  });
});

describe('availability and automatic assignment', () => {
  test('presence lists staff with status and online state; auto-assign gives unassigned tickets to available staff', async () => {
    await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status,assignee_id) VALUES('u1','cust2','Unassigned one','x','normal','open',NULL),('u2','cust2','Unassigned two','x','normal','open',NULL)`);
    expect((await call('put', 'staff-me', 'STAFF', 'staff2').send({status: 'AWAY'})).status).toBe(200);
    const board = await call('get', 'staff-presence', 'STAFF', 'staff');
    expect(board.status).toBe(200);
    expect(board.body.people.find(person => person.id === 'staff2')).toMatchObject({status: 'AWAY', online: true});
    expect(board.body.unassignedOpen).toBe(2);
    expect((await call('post', 'staff-center/auto-assign/run', 'STAFF', 'staff').send({mode: 'least_busy'})).status).toBe(403);
    const run = await call('post', 'staff-center/auto-assign/run').send({mode: 'least_busy'});
    expect(run.status).toBe(200);
    expect(run.body.assigned.map(item => item.staffId)).toEqual(['staff', 'staff']); // staff2 is away
    expect((await db.query(`SELECT count(*)::int AS n FROM support_tickets WHERE assignee_id IS NULL`)).rows[0].n).toBe(0);
  });
});

describe('coaching', () => {
  test('administrators add goals and notes; staff see and complete only their own', async () => {
    expect((await call('post', 'staff-center/feedback', 'STAFF', 'staff2').send({staffId: 'staff', kind: 'note', body: 'x'})).status).toBe(403);
    const goal = await call('post', 'staff-center/feedback').send({staffId: 'staff', kind: 'goal', body: 'First reply under 2 hours', dueOn: '2027-01-31'});
    expect(goal.status).toBe(201);
    await call('post', 'staff-center/feedback').send({staffId: 'staff2', kind: 'praise', body: 'Great work'}).expect(201);
    const mine = await call('get', 'my-feedback', 'STAFF', 'staff');
    expect(mine.body.feedback).toHaveLength(1);
    expect(mine.body.satisfaction).toMatchObject({up: 1, percent: 100});
    expect((await call('post', `my-feedback/${goal.body.feedback.id}/done`, 'STAFF', 'staff2')).status).toBe(404);
    expect((await call('post', `my-feedback/${goal.body.feedback.id}/done`, 'STAFF', 'staff')).status).toBe(200);
    expect((await call('get', 'my-feedback', 'STAFF', 'staff')).body.feedback[0].doneAt).not.toBeNull();
  });
});

describe('access reviews', () => {
  test('only a Super Admin reviews; lapsed reviews remove permissions automatically', async () => {
    await db.query(`UPDATE users SET created_at=NOW()-INTERVAL '200 days' WHERE id='staff2'`);
    const list = await call('get', 'staff-center/access-reviews');
    expect(list.status).toBe(200);
    expect(list.body.removedNow).toBe(1); // staff2: due 110 days ago, past the 14-day grace
    expect(list.body.canReview).toBe(false);
    expect((await db.query(`SELECT operations_permissions FROM users WHERE id='staff2'`)).rows[0].operations_permissions).toEqual([]);
    expect((await call('post', 'staff-center/access-reviews/staff').send({decision: 'confirm'})).status).toBe(403);
    const confirmed = await call('post', 'staff-center/access-reviews/staff', 'SUPER_ADMIN', 'root').send({decision: 'confirm'});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.permissions).toEqual(['billing']);
    const after = await call('get', 'staff-center/access-reviews', 'SUPER_ADMIN', 'root');
    expect(after.body.people.find(person => person.id === 'staff')).toMatchObject({lastDecision: 'confirmed', state: 'ok'});
  });
});

describe('onboarding and offboarding', () => {
  test('the checklist is computed from real data; offboarding does every step at once', async () => {
    const mine = await call('get', 'my-onboarding', 'STAFF', 'staff');
    expect(mine.status).toBe(200);
    const items = Object.fromEntries(mine.body.checklist.items.map(item => [item.key, item.done]));
    expect(items).toMatchObject({mfa: true, permissions: true, idcard: false, training: false});
    expect((await call('post', 'staff-center/lifecycle/staff/check').send({item: 'training', done: true})).status).toBe(200);
    expect((await call('post', 'staff-center/lifecycle/staff/check').send({item: 'mfa', done: true})).status).toBe(400); // automatic items
    expect((await call('get', 'staff-center/lifecycle')).body.people.find(person => person.id === 'staff').items.find(item => item.key === 'training').done).toBe(true);

    await db.query(`INSERT INTO operations_records(id,kind,owner_id,owner_name,status,payload) VALUES('card1','staff_id_card','admin','Ada','ACTIVE','{"userId":"staff"}')`);
    expect((await call('post', 'staff-center/offboard/staff').send({reassignTo: 'staff2'})).status).toBe(400); // must confirm
    expect((await call('post', 'staff-center/offboard/staff', 'STAFF', 'staff2').send({confirm: true})).status).toBe(403);
    expect((await call('post', 'staff-center/offboard/admin2').send({confirm: true})).status).toBe(403); // administrators need a Super Admin
    const out = await call('post', 'staff-center/offboard/staff').send({confirm: true, reassignTo: 'staff2', reason: 'Left the company'});
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({cardsRevoked: 1, sessionsRevoked: 1, ticketsReassigned: 3}) // t2 and the two auto-assigned tickets;
    const user = (await db.query(`SELECT operations_suspended,operations_permissions FROM users WHERE id='staff'`)).rows[0];
    expect(user).toMatchObject({operations_suspended: true, operations_permissions: []});
    expect((await db.query(`SELECT count(*)::int AS n FROM support_tickets WHERE assignee_id='staff2' AND resolved_at IS NULL`)).rows[0].n).toBe(4);
    await db.query(`UPDATE users SET operations_suspended=false WHERE id='staff'`);
  });
});

describe('announcements and alerts', () => {
  test('administrators post; staff read; read receipts are counted', async () => {
    expect((await call('post', 'staff-center/announcements', 'STAFF', 'staff').send({title: 'x', body: 'y'})).status).toBe(403);
    const posted = await call('post', 'staff-center/announcements').send({title: 'Holiday hours', body: 'We close at 3pm Friday.', tone: 'warning', expiresInDays: 7});
    expect(posted.status).toBe(201);
    const mine = await call('get', 'my-announcements', 'STAFF', 'staff2');
    expect(mine.body).toMatchObject({unread: 1});
    expect((await call('get', 'staff-badges', 'STAFF', 'staff2')).body.announcements).toBe(1);
    await call('post', `my-announcements/${posted.body.announcement.id}/read`, 'STAFF', 'staff2').expect(200);
    expect((await call('get', 'my-announcements', 'STAFF', 'staff2')).body.unread).toBe(0);
    const admin = await call('get', 'staff-center/announcements');
    expect(admin.body.announcements[0]).toMatchObject({title: 'Holiday hours', reads: 2}); // the author and staff2
    await call('post', `staff-center/announcements/${posted.body.announcement.id}/archive`).expect(200);
    expect((await call('get', 'my-announcements', 'STAFF', 'staff2')).body.announcements).toHaveLength(0);
  });

  test('alerts flag lookup bursts and new-device sign-ins, for administrators only, and can be acknowledged', async () => {
    await call('put', 'staff-center/settings').send({changes: {lookupAlertPerHour: 3}}).expect(200);
    await db.query(`INSERT INTO operations_lookup_grants(id,staff_id,user_id,method,expires_at) VALUES
      ('g2','staff2','cust1','email_code',NOW()),('g3','staff2','cust2','email_code',NOW())`);
    expect((await call('get', 'staff-center/alerts', 'STAFF', 'staff2')).status).toBe(403);
    const alerts = await call('get', 'staff-center/alerts');
    expect(alerts.status).toBe(200);
    const kinds = alerts.body.alerts.map(alert => `${alert.kind}:${alert.staffId}`);
    expect(kinds).toEqual(expect.arrayContaining(['lookups:staff2', 'device:staff2']));
    const device = alerts.body.alerts.find(alert => alert.kind === 'device');
    await call('post', 'staff-center/alerts/ack').send({key: device.key}).expect(200);
    const after = await call('get', 'staff-center/alerts');
    expect(after.body.alerts.find(alert => alert.key === device.key).acknowledgedAt).not.toBeNull();
    expect(after.body.open).toBe(alerts.body.open - 1);
  });

  test('working-hours check uses the configured time zone', () => {
    const noonUtc = new Date('2026-06-01T12:00:00Z');
    expect(localHour(noonUtc, 'UTC')).toBe(12);
    expect(localHour(noonUtc, 'America/New_York')).toBe(8);
  });
});
