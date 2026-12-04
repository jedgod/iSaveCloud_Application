// Staff Management Center endpoints (src/routes/staff-center.js), exercised through the real operations router against an
// isolated schema in the dedicated test database. Same harness as operations.integration.test.js.
const {Pool} = require('pg');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {createOperationsRouter} = require('../src/routes/operations');
const {pool: appPool} = require('../src/db');

const namespace = `staff_center_test_${crypto.randomBytes(6).toString('hex')}`;
let db, root, app;
const call = (method, path, role = 'ADMIN', id = 'admin') =>
  request(app)[method](`/operations/${path}`).set('x-role', role).set('x-user', id);

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes('test')) throw new Error('Dedicated test database is required.');
  root = new Pool({connectionString: process.env.DATABASE_URL});
  await root.query(`CREATE SCHEMA ${namespace}`);
  db = new Pool({connectionString: process.env.DATABASE_URL, options: `-c search_path=${namespace}`});
  await db.query(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,full_name TEXT,name TEXT,role TEXT,plan_id TEXT,account_deleted_at TIMESTAMP,email_verified BOOLEAN DEFAULT true);
  CREATE TABLE plans(id TEXT PRIMARY KEY,tier TEXT,name TEXT);
  INSERT INTO plans VALUES('free','FREE','Free');
  INSERT INTO users(id,email,full_name,role,plan_id) VALUES
    ('admin','admin@example.invalid','Admin','ADMIN','free'),
    ('admin2','admin2@example.invalid','Other Admin','ADMIN','free'),
    ('root','root@example.invalid','Root','SUPER_ADMIN','free'),
    ('staff','staff@example.invalid','Sam Staff','STAFF','free'),
    ('directory-staff','directory-staff@example.invalid','Dee Directory','STAFF','free'),
    ('customer','customer@example.invalid','Customer','USER','free');
  ALTER TABLE users ADD COLUMN operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
  UPDATE users SET operations_permissions='["directory"]'::jsonb WHERE id='directory-staff';
  CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,"userId" TEXT,revoked_at TIMESTAMP,expires_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW(),last_used_at TIMESTAMP,mfa_verified_at TIMESTAMP);
  INSERT INTO auth_sessions(id,"userId",expires_at,last_used_at) VALUES
    ('s1','staff',NOW()+INTERVAL '1 day',NOW()),('s2','staff',NOW()+INTERVAL '1 day',NOW()),('current','admin',NOW()+INTERVAL '1 day',NOW());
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
  // The router creates its schema (support_tickets columns, operations_* tables) on first use.
  expect((await call('get', 'staff-center/settings')).status).toBe(200);
  await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status,assignee_id,created_at,first_response_at,resolved_at) VALUES
    ('t1','customer','One','x','high','resolved','staff',NOW()-INTERVAL '2 days',NOW()-INTERVAL '2 days'+INTERVAL '1 hour',NOW()-INTERVAL '2 days'+INTERVAL '10 hours'),
    ('t2','customer','Two','x','normal','open','staff',NOW()-INTERVAL '1 day',NOW()-INTERVAL '1 day'+INTERVAL '6 hours',NULL),
    ('t3','customer','Three','x','normal','open',NULL,NOW()-INTERVAL '1 day',NULL,NULL)`);
});

afterAll(async () => {
  if (db) await db.end();
  if (root) {
    await root.query(`DROP SCHEMA ${namespace} CASCADE`);
    await root.end();
  }
  await appPool.end();
});

describe('staff settings', () => {
  test('defaults are returned and only administrators can change them', async () => {
    const read = await call('get', 'staff-center/settings', 'STAFF', 'directory-staff');
    expect(read.status).toBe(200);
    expect(read.body.settings).toMatchObject({inviteExpiryHours: 24, requireStaffMfa: false, firstResponseTargetHours: 4});
    expect((await call('put', 'staff-center/settings', 'STAFF', 'directory-staff').send({changes: {inviteExpiryHours: 72}})).status).toBe(403);
    expect((await call('put', 'staff-center/settings').send({changes: {inviteExpiryHours: 5}})).status).toBe(400);
    expect((await call('put', 'staff-center/settings').send({changes: {firstResponseTargetHours: 0}})).status).toBe(400);
  });

  test('invitation expiry follows the setting', async () => {
    expect((await call('put', 'staff-center/settings').send({changes: {inviteExpiryHours: 72}})).status).toBe(200);
    const invite = await call('post', 'invitations').send({email: 'new.staff@example.invalid', role: 'STAFF'});
    expect(invite.status).toBe(201);
    expect(invite.body.expiresInHours).toBe(72);
    const row = (await db.query(`SELECT EXTRACT(EPOCH FROM expires_at-NOW())/3600 AS h FROM operations_invitations WHERE id=$1`, [invite.body.id])).rows[0];
    expect(Number(row.h)).toBeGreaterThan(71);
    expect(Number(row.h)).toBeLessThanOrEqual(72);
  });

  test('"require MFA for staff" refuses staff without MFA and lets MFA staff through', async () => {
    expect((await call('put', 'staff-center/settings').send({changes: {requireStaffMfa: true}})).status).toBe(200);
    const blocked = await call('get', 'staff-center/performance', 'STAFF', 'directory-staff');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('STAFF_MFA_REQUIRED');
    await db.query(`INSERT INTO user_mfa_settings VALUES('directory-staff',true)`);
    expect((await call('get', 'staff-center/performance', 'STAFF', 'directory-staff')).status).toBe(200);
    expect((await call('get', 'staff-center/settings')).status).toBe(200); // administrators are not affected
    expect((await call('put', 'staff-center/settings').send({changes: {requireStaffMfa: false}})).status).toBe(200);
  });
});

describe('performance', () => {
  test('staff without the directory permission cannot read it', async () => {
    expect((await call('get', 'staff-center/performance', 'STAFF', 'staff')).status).toBe(403);
  });

  test('per-person figures come from assigned tickets and the configured targets', async () => {
    const response = await call('get', 'staff-center/performance?days=7');
    expect(response.status).toBe(200);
    expect(response.body.days).toBe(7);
    expect(response.body.targets).toEqual({firstResponseHours: 4, resolutionHours: 48});
    const sam = response.body.staff.find(person => person.id === 'staff');
    expect(sam).toMatchObject({assigned: 2, resolved: 1, open: 1, avgFirstResponseHours: 3.5, avgResolutionHours: 10, firstResponseOnTarget: 50, resolutionOnTarget: 100});
    expect(response.body.staff.some(person => person.id === 'customer')).toBe(false);
    expect(response.body.totals).toMatchObject({assigned: 2, resolved: 1, open: 1, unassignedOpen: 1});
    expect(response.body.series).toHaveLength(7);
    expect(response.body.series.reduce((sum, day) => sum + day.resolved, 0)).toBe(1);
  });
});

describe('access control', () => {
  test('lists staff with live sessions and MFA', async () => {
    const response = await call('get', 'staff-center/access');
    expect(response.status).toBe(200);
    expect(response.body.staff.find(person => person.id === 'staff')).toMatchObject({activeSessions: 2, mfa: true, suspended: false});
    expect(typeof response.body.passwordResetAvailable).toBe('boolean');
  });

  test('signs a staff member out everywhere, never yourself, never an administrator unless Super Admin', async () => {
    const out = await call('post', 'staff-center/access/staff/sign-out');
    expect(out.status).toBe(200);
    expect(out.body.revoked).toBe(2);
    expect((await db.query(`SELECT count(*)::int AS c FROM auth_sessions WHERE "userId"='staff' AND revoked_at IS NULL`)).rows[0].c).toBe(0);
    expect((await call('post', 'staff-center/access/admin/sign-out')).status).toBe(400);
    expect((await call('post', 'staff-center/access/admin2/sign-out')).status).toBe(403);
    expect((await call('post', 'staff-center/access/admin2/sign-out', 'SUPER_ADMIN', 'root')).status).toBe(200);
    expect((await call('post', 'staff-center/access/customer/sign-out')).status).toBe(404);
    expect((await call('post', 'staff-center/access/staff/sign-out', 'STAFF', 'directory-staff')).status).toBe(403);
  });

  test('password reset says plainly when email delivery is not configured', async () => {
    const saved = {...process.env};
    for (const key of ['PUBLIC_WEB_URL', 'RESEND_API_KEY', 'PASSWORD_RESET_FROM', 'PASSWORD_RESET_OUTBOX_KEY']) delete process.env[key];
    try {
      const response = await call('post', 'staff-center/access/staff/password-reset');
      expect(response.status).toBe(503);
      expect(response.body.code).toBe('PASSWORD_RESET_UNAVAILABLE');
    } finally {
      Object.assign(process.env, saved);
    }
  });
});

describe('ID cards', () => {
  test('issue, verify, supersede and revoke', async () => {
    const first = await call('post', 'staff-center/id-cards').send({userId: 'staff'});
    expect(first.status).toBe(201);
    expect(first.body.card).toMatchObject({userId: 'staff', name: 'Sam Staff', role: 'STAFF', status: 'ACTIVE'});
    expect(first.body.card.serial).toMatch(/^ISC-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const days = (Date.parse(first.body.card.expiresAt) - Date.parse(first.body.card.issuedAt)) / 86_400_000;
    expect(Math.round(days)).toBe(365);

    const verified = await call('get', `staff-center/id-cards/verify?serial=${first.body.card.serial}`, 'STAFF', 'directory-staff');
    expect(verified.body).toMatchObject({found: true, valid: true});

    const second = await call('post', 'staff-center/id-cards').send({userId: 'staff'});
    expect(second.status).toBe(201);
    expect((await call('get', `staff-center/id-cards/verify?serial=${first.body.card.serial}`)).body).toMatchObject({found: true, valid: false, card: {status: 'SUPERSEDED'}});

    expect((await call('post', `staff-center/id-cards/${second.body.card.id}/revoke`)).status).toBe(200);
    expect((await call('get', `staff-center/id-cards/verify?serial=${second.body.card.serial}`)).body).toMatchObject({valid: false, card: {status: 'REVOKED'}});
    expect((await call('post', `staff-center/id-cards/${second.body.card.id}/revoke`)).status).toBe(404);

    expect((await call('get', 'staff-center/id-cards/verify?serial=nonsense')).status).toBe(400);
    expect((await call('get', 'staff-center/id-cards/verify?serial=ISC-AAAAA-AAAAA')).body).toEqual({found: false, serial: 'ISC-AAAAA-AAAAA'});
    expect((await call('post', 'staff-center/id-cards').send({userId: 'customer'})).status).toBe(404);
    expect((await call('post', 'staff-center/id-cards', 'STAFF', 'directory-staff').send({userId: 'staff'})).status).toBe(403);
    expect((await call('get', 'staff-center/id-cards')).body.cards.length).toBe(2);
  });
});

describe('teams', () => {
  test('rename and delete a team; deleting unassigns its members', async () => {
    const team = await call('post', 'teams').send({name: 'Night Shift'});
    expect(team.status).toBe(201);
    expect((await call('patch', 'users/staff').send({action: 'team', value: team.body.id})).status).toBe(200);
    expect((await call('patch', `teams/${team.body.id}`).send({name: 'Overnight'})).status).toBe(200);
    expect((await call('patch', `teams/${team.body.id}`).send({name: ''})).status).toBe(400);
    const removed = await call('delete', `teams/${team.body.id}`);
    expect(removed.body).toEqual({deleted: true, membersUnassigned: 1});
    expect((await db.query(`SELECT count(*)::int AS c FROM operations_user_teams WHERE user_id='staff'`)).rows[0].c).toBe(0);
    expect((await call('delete', `teams/${team.body.id}`)).status).toBe(404);
    expect((await call('delete', 'teams/x', 'STAFF', 'directory-staff')).status).toBe(403);
  });
});

describe('ID card photos', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  test('an uploaded photo is kept with the card, left out of lists, and returned on verify', async () => {
    const issued = await call('post', 'staff-center/id-cards').send({userId: 'directory-staff', photo: PNG});
    expect(issued.status).toBe(201);
    expect(issued.body.card.hasPhoto).toBe(true);
    const listed = (await call('get', 'staff-center/id-cards')).body.cards.find(card => card.id === issued.body.card.id);
    expect(listed).toMatchObject({hasPhoto: true});
    expect(listed.photo).toBeUndefined();
    expect((await call('get', `staff-center/id-cards/${issued.body.card.id}/photo`)).body).toEqual({photo: PNG});
    expect((await call('get', `staff-center/id-cards/verify?serial=${issued.body.card.serial}`)).body.card.photo).toBe(PNG);
    expect((await call('get', 'staff-center/id-cards/nope/photo')).status).toBe(404);
  });
  test('a non-image photo is refused; without one the profile photo is used when there is one', async () => {
    expect((await call('post', 'staff-center/id-cards').send({userId: 'staff', photo: 'data:text/html;base64,PHA+'})).status).toBe(400);
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
    await db.query(`UPDATE users SET avatar_url=$1 WHERE id='staff'`, [PNG]);
    const issued = await call('post', 'staff-center/id-cards').send({userId: 'staff'});
    expect(issued.body.card.hasPhoto).toBe(true);
  });
});

describe('ID card QR verification and live status', () => {
  test('the QR token is signed: it verifies, and any altered or forged token fails', async () => {
    const issued = await call('post', 'staff-center/id-cards').send({userId: 'staff'});
    const {id, serial, verifyToken} = issued.body.card;
    expect(verifyToken).toMatch(new RegExp(`^${id}\.[A-Za-z0-9_-]{43}$`));
    const good = await call('get', `staff-center/id-cards/verify?token=${encodeURIComponent(verifyToken)}`, 'STAFF', 'directory-staff');
    expect(good.body).toMatchObject({found: true, valid: true, account: {active: true}, card: {serial}});
    expect(good.body.card.verifyToken).toBeUndefined();

    const last = verifyToken.slice(-1) === 'A' ? 'B' : 'A';
    const altered = await call('get', `staff-center/id-cards/verify?token=${encodeURIComponent(verifyToken.slice(0, -1) + last)}`);
    expect(altered.body).toEqual({found: false, forged: true});
    expect((await call('get', 'staff-center/id-cards/verify?token=hello')).status).toBe(400);
    expect((await db.query(`SELECT count(*)::int AS c FROM operations_audit WHERE action='Staff ID card verification failed'`)).rows[0].c).toBeGreaterThan(0);
    expect((await call('get', `staff-center/id-cards/verify?token=${encodeURIComponent(verifyToken)}`, 'STAFF', 'staff')).status).toBe(403); // verifying needs the directory permission
  });

  test('a card stops verifying while its holder is suspended, and is revoked when their staff role is removed', async () => {
    const {serial} = (await call('post', 'staff-center/id-cards').send({userId: 'staff'})).body.card;
    expect((await call('patch', 'users/staff').send({action: 'access', value: false})).status).toBe(200);
    const suspended = (await call('get', `staff-center/id-cards/verify?serial=${serial}`)).body;
    expect(suspended).toMatchObject({found: true, valid: false, account: {active: false, reason: 'The account is suspended.'}, card: {status: 'ACTIVE'}});
    expect((await call('patch', 'users/staff').send({action: 'access', value: true})).status).toBe(200);
    expect((await call('get', `staff-center/id-cards/verify?serial=${serial}`)).body.valid).toBe(true);

    expect((await call('patch', 'users/staff').send({action: 'role', value: 'USER'})).status).toBe(200);
    expect((await call('get', `staff-center/id-cards/verify?serial=${serial}`)).body).toMatchObject({valid: false, account: {active: false}, card: {status: 'REVOKED'}});
  });
});

describe('staff roster (staff workspace)', () => {
  test('any staff account can read staff and departments only; customers and invitations are never included', async () => {
    const roster = await call('get', 'staff-roster', 'STAFF', 'directory-staff');
    expect(roster.status).toBe(200);
    const ids = roster.body.users.map(user => user.id);
    expect(ids).toEqual(expect.arrayContaining(['admin', 'root', 'directory-staff']));
    expect(ids).not.toContain('customer');
    expect(roster.body.invites).toEqual([]);
    expect(roster.body.users[0]).not.toHaveProperty('permissions');
    expect(roster.body.users.find(user => user.id === 'directory-staff')).toMatchObject({role: 'STAFF', mfa: true});
    expect((await call('get', 'directory', 'STAFF', 'directory-staff')).status).toBe(403); // the full directory stays administrator-only
    await db.query(`UPDATE users SET operations_permissions='[]'::jsonb WHERE id='directory-staff'`);
    expect((await call('get', 'staff-roster', 'STAFF', 'directory-staff')).status).toBe(200); // no department permission needed
    expect((await call('get', 'staff-roster', 'USER', 'customer')).status).toBe(403);
  });
});

describe('my staff ID card (staff workspace)', () => {
  test('staff see only their own card, without any department permission', async () => {
    expect((await call('get', 'my-staff-card', 'STAFF', 'directory-staff')).body.card).toMatchObject({userId: 'directory-staff'});
    const issued = (await call('post', 'staff-center/id-cards').send({userId: 'directory-staff'})).body.card;
    const mine = await call('get', 'my-staff-card', 'STAFF', 'directory-staff');
    expect(mine.status).toBe(200);
    expect(mine.body.card).toMatchObject({id: issued.id, userId: 'directory-staff', status: 'ACTIVE'});
    expect(typeof mine.body.card.verifyToken).toBe('string');
    expect((await call('get', 'my-staff-card', 'ADMIN', 'admin2')).body).toEqual({card: null, photo: null});
    expect((await call('get', 'staff-center/id-cards', 'STAFF', 'directory-staff')).status).toBe(403); // everyone's cards stay off limits
    expect((await call('get', 'my-staff-card', 'USER', 'customer')).status).toBe(403);
  });
});

describe('my access, role and permissions (staff workspace)', () => {
  test('staff read only their own account and can sign out their other sessions', async () => {
    await db.query(`UPDATE users SET operations_permissions='["audit"]'::jsonb WHERE id='directory-staff'`);
    await db.query(`ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS user_agent TEXT, ADD COLUMN IF NOT EXISTS ip_address TEXT`);
    await db.query(`INSERT INTO auth_sessions(id,"userId",expires_at,last_used_at) VALUES('d1','directory-staff',NOW()+INTERVAL '1 day',NOW()),('d2','directory-staff',NOW()+INTERVAL '1 day',NOW()),('a9','admin2',NOW()+INTERVAL '1 day',NOW())`);
    const mine = await call('get', 'my-staff-access', 'STAFF', 'directory-staff');
    expect(mine.status).toBe(200);
    expect(mine.body.account).toMatchObject({id: 'directory-staff', role: 'STAFF', permissions: ['audit'], mfa: true, suspended: false});
    expect(mine.body.activeSessions).toBe(2);
    expect(mine.body.devices).toHaveLength(1); // both sessions come from the same browser and address: one device
    expect(mine.body.devices[0]).toMatchObject({sessions: 2, current: false});
    expect(mine.body.devices[0].id).toBeUndefined();
    expect(JSON.stringify(mine.body)).not.toContain('admin2');

    const out = await call('post', 'my-staff-access/sign-out-others', 'STAFF', 'directory-staff');
    expect(out.body.revoked).toBe(2); // the test's session id 'current' belongs to nobody here, so both go
    expect((await db.query(`SELECT count(*)::int AS c FROM auth_sessions WHERE "userId"='admin2' AND revoked_at IS NULL`)).rows[0].c).toBe(1);
    expect((await call('get', 'staff-center/access', 'STAFF', 'directory-staff')).status).toBe(403); // everyone's access stays admin-only
    expect((await call('get', 'my-staff-access', 'USER', 'customer')).status).toBe(403);
  });
});

describe('my assignments (staff workspace)', () => {
  test('staff see only their own tickets, with targets and overdue work, without any department permission', async () => {
    await db.query(`UPDATE users SET operations_permissions='[]'::jsonb WHERE id='directory-staff'`);
    await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status,assignee_id,created_at,first_response_at,resolved_at) VALUES
      ('m1','customer','Mine solved','x','high','resolved','directory-staff',NOW()-INTERVAL '3 days',NOW()-INTERVAL '3 days'+INTERVAL '2 hours',NOW()-INTERVAL '3 days'+INTERVAL '20 hours'),
      ('m2','customer','Mine waiting','x','urgent','open','directory-staff',NOW()-INTERVAL '6 hours',NULL,NULL),
      ('m3','customer','Mine fresh','x','normal','open','directory-staff',NOW()-INTERVAL '1 hour',NULL,NULL),
      ('o1','customer','Someone else','x','normal','open','admin',NOW()-INTERVAL '1 hour',NULL,NULL)`);
    const mine = await call('get', 'my-assignments?days=7', 'STAFF', 'directory-staff');
    expect(mine.status).toBe(200);
    expect(mine.body.totals).toMatchObject({received: 3, resolved: 1, open: 2, overdue: 1, awaitingReply: 2});
    expect(mine.body.rates).toMatchObject({avgFirstResponseHours: 2, avgResolutionHours: 20, firstResponseOnTarget: 100, resolutionOnTarget: 100});
    expect(mine.body.open.map(ticket => ticket.subject)).toEqual(['Mine waiting', 'Mine fresh']); // overdue first
    expect(mine.body.open[0]).toMatchObject({overdue: true, awaitingReply: true});
    expect(JSON.stringify(mine.body)).not.toContain('Someone else');
    expect(mine.body.series).toHaveLength(7);
    expect((await call('get', 'staff-center/performance', 'STAFF', 'directory-staff')).status).toBe(403); // the team report stays gated
    expect((await call('get', 'my-assignments', 'USER', 'customer')).status).toBe(403);
  });
});
