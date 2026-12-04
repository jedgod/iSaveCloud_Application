const {Pool} = require('pg');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {
  createOperationsRouter,
  operationalPolicy,
} = require('../src/routes/operations');
const {pool: appPool} = require('../src/db');
const namespace = `operations_test_${crypto.randomBytes(6).toString('hex')}`;
let db, root, app;
const call = (method, path, role = 'STAFF', id = 'staff') =>
  request(app)
    [method](`/operations/${path}`)
    .set('x-role', role)
    .set('x-user', id);
beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes('test'))
    throw new Error('Dedicated test database is required.');
  root = new Pool({connectionString: process.env.DATABASE_URL});
  await root.query(`CREATE SCHEMA ${namespace}`);
  db = new Pool({
    connectionString: process.env.DATABASE_URL,
    options: `-c search_path=${namespace}`,
  });
  await db.query(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,full_name TEXT,name TEXT,role TEXT,plan_id TEXT,account_deleted_at TIMESTAMP,email_verified BOOLEAN DEFAULT true);
  CREATE TABLE plans(id TEXT PRIMARY KEY,tier TEXT,name TEXT);
  INSERT INTO plans VALUES('free','FREE','Free'),('pro','PRO','Professional');
  INSERT INTO users(id,email,full_name,role,plan_id) VALUES('admin','admin@example.invalid','Admin','ADMIN','free'),('reviewer','reviewer@example.invalid','Reviewer','ADMIN','free'),('staff','staff@example.invalid','Staff','STAFF','free'),('customer','private@example.invalid','Customer','USER','free'),('database','database@example.invalid','Database','DATABASE_ADMIN','free'),('root','root@example.invalid','Root','SUPER_ADMIN','free'),('support-only','support-only@example.invalid','Support Only','STAFF','free'),('directory-staff','directory-staff@example.invalid','Directory Staff','STAFF','free');
  -- Staff have the "support" department by default; every other department needs an explicit grant (security/operations-permissions.js).
  -- This fixture staff member is granted the departments these tests exercise. "directory" stays ungranted on purpose (see the directory test).
  ALTER TABLE users ADD COLUMN operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
  UPDATE users SET operations_permissions='["storage","sharing","security","billing","platform","communications","audit"]'::jsonb WHERE id='staff';
  UPDATE users SET operations_permissions='["directory"]'::jsonb WHERE id='directory-staff';
  CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,"userId" TEXT,revoked_at TIMESTAMP,expires_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW(),last_used_at TIMESTAMP,mfa_verified_at TIMESTAMP);
  INSERT INTO auth_sessions(id,"userId",expires_at) VALUES('session-customer','customer',NOW()+INTERVAL '1 day'),('current','root',NOW()+INTERVAL '1 day');
  CREATE TABLE support_tickets(id TEXT PRIMARY KEY,user_id TEXT,subject TEXT,message TEXT,priority TEXT,status TEXT,created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT NOW());
  INSERT INTO support_tickets(id,user_id,subject,message,priority,status) VALUES('case-1','customer','A support issue','Details','high','open');`);
  app = express();
  app.use(express.json());
  app.use(
    createOperationsRouter(db, (req, _res, next) => {
      const id = req.headers['x-user'] || 'staff';
      req.user = {
        id,
        email:
          id === 'customer'
            ? 'private@example.invalid'
            : `${id}@example.invalid`,
        name: id,
        role: req.headers['x-role'] || 'STAFF',
      };
      req.auth = {userId: id, sessionId: 'current'};
      next();
    }),
  );
});
afterAll(async () => {
  if (db) await db.end();
  if (root) {
    await root.query(`DROP SCHEMA ${namespace} CASCADE`);
    await root.end();
  }
  await appPool.end();
});
describe('department permissions (staff are limited to the departments they are granted)', () => {
  test('a staff member with no grants keeps "support" but is refused every other department', async () => {
    expect((await call('get', 'summary', 'STAFF', 'support-only')).status).toBe(200);
    // Some department endpoints are administrator-only at route level; only compare the ones a fully granted staff member can open.
    const staffOpens = [];
    for (const path of ['files-overview', 'storage-assist', 'sharing-assist', 'security-overview', 'billing-overview', 'incident-overview', 'comms-overview', 'audit-logs']) {
      if ((await call('get', path, 'STAFF', 'staff')).status === 200) staffOpens.push(path);
    }
    expect(staffOpens.length).toBeGreaterThanOrEqual(4);
    for (const path of staffOpens) {
      const res = await call('get', path, 'STAFF', 'support-only');
      expect([path, res.status, res.body.code]).toEqual([path, 403, 'DEPARTMENT_PERMISSION_REQUIRED']);
    }
  });

  test('administrators are not limited by department grants', async () => {
    expect((await call('get', 'files-overview', 'ADMIN', 'admin')).status).toBe(200);
  });

  test('a refused department access is recorded in the audit trail', async () => {
    await call('get', 'storage-overview', 'STAFF', 'support-only');
    const rows = (await db.query(`SELECT count(*)::int c FROM operations_audit WHERE action = 'Department access denied'`)).rows[0];
    expect(rows.c).toBeGreaterThan(0);
  });

  test('only a Super Admin may change department access, and with invalid names it is refused', async () => {
    const grant = (role, id, body) => call('patch', 'permissions/support-only', role, id).send(body);
    expect((await grant('STAFF', 'staff', {permissions: ['storage']})).status).toBe(403);
    expect((await grant('ADMIN', 'admin', {permissions: ['storage']})).status).toBe(403);
    expect((await grant('SUPER_ADMIN', 'root', {permissions: ['everything']})).status).toBe(400);
    expect((await grant('SUPER_ADMIN', 'root', {permissions: ['storage', 'storage']})).status).toBe(400);
    expect((await grant('SUPER_ADMIN', 'root', {permissions: 'storage'})).status).toBe(400);
  });

  test('a Super Admin needs MFA verified in the last five minutes, then the grant takes effect and can be removed', async () => {
    const grant = permissions => call('patch', 'permissions/support-only', 'SUPER_ADMIN', 'root').send({permissions});
    expect((await grant(['storage'])).status).toBe(403); // no MFA on the session
    await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - INTERVAL '10 minutes' WHERE id = 'current'`);
    expect((await grant(['storage'])).status).toBe(403); // too old
    await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id = 'current'`);
    expect((await grant(['storage'])).status).toBe(200);
    expect((await call('get', 'files-overview', 'STAFF', 'support-only')).status).toBe(200);
    expect((await call('get', 'security-overview', 'STAFF', 'support-only')).status).toBe(403); // only what was granted
    expect((await grant([])).status).toBe(200);
    expect((await call('get', 'files-overview', 'STAFF', 'support-only')).status).toBe(403);
  });

  test('permissions can only be set on a staff account', async () => {
    await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id = 'current'`);
    expect((await call('patch', 'permissions/customer', 'SUPER_ADMIN', 'root').send({permissions: ['storage']})).status).toBe(404);
  });
});

test.each(['USER', 'DATABASE_ADMIN', 'UNKNOWN'])(
  'blocks %s from operational data',
  async role => {
    await call('get', 'summary', role).expect(403);
  },
);
test('boots persistent schema and returns masked staff account results', async () => {
  const response = await call(
    'get',
    'users?q=private%40example.invalid',
    'STAFF',
    'directory-staff',
  ).expect(200);
  expect(response.body.users).toHaveLength(1);
  expect(response.body.users[0].email).toBe('p***@example.invalid');
  expect(response.body.users[0].name).toBe('Customer');
});
test('parameterizes account search instead of interpreting SQL', async () => {
  const response = await call(
    'get',
    `users?q=${encodeURIComponent("' OR true --")}`,
    'STAFF',
    'directory-staff',
  ).expect(200);
  expect(response.body.users).toEqual([]);
});
test('staff cannot mutate account roles or policies', async () => {
  await call('patch', 'users/customer')
    .send({action: 'role', value: 'ADMIN'})
    .expect(403);
  await call('put', 'policies').send({}).expect(403);
});
test('administrator role change revokes existing customer sessions and records audit', async () => {
  await call('patch', 'users/customer', 'ADMIN', 'admin')
    .send({action: 'role', value: 'STAFF'})
    .expect(200);
  expect(
    (await db.query(`SELECT role FROM users WHERE id='customer'`)).rows[0].role,
  ).toBe('STAFF');
  expect(
    (
      await db.query(
        `SELECT revoked_at FROM auth_sessions WHERE id='session-customer'`,
      )
    ).rows[0].revoked_at,
  ).toBeTruthy();
  expect(
    (
      await db.query(
        `SELECT count(*)::int AS count FROM operations_audit WHERE action='Account role changed'`,
      )
    ).rows[0].count,
  ).toBe(1);
  await db.query(`UPDATE users SET role='USER' WHERE id='customer'`);
});
test('cannot change own role, grant super admin, or modify database admin', async () => {
  await call('patch', 'users/admin', 'ADMIN', 'admin')
    .send({action: 'role', value: 'USER'})
    .expect(409);
  await call('patch', 'users/customer', 'ADMIN', 'admin')
    .send({action: 'role', value: 'SUPER_ADMIN'})
    .expect(400);
  await call('patch', 'users/database', 'ADMIN', 'admin')
    .send({action: 'quota', value: 20})
    .expect(403);
});
test('suspension and restored access persist', async () => {
  await call('patch', 'users/customer', 'ADMIN', 'admin')
    .send({action: 'access', value: false})
    .expect(200);
  expect(
    (
      await db.query(
        `SELECT operations_suspended FROM users WHERE id='customer'`,
      )
    ).rows[0].operations_suspended,
  ).toBe(true);
  await call('patch', 'users/customer', 'ADMIN', 'admin')
    .send({action: 'access', value: true})
    .expect(200);
});
test('quota review applies once, only after admin approval', async () => {
  const result = await call('post', 'records')
    .send({
      kind: 'review',
      payload: {
        action: 'quota',
        userId: 'customer',
        quotaGb: 42,
        note: 'Verified support request',
      },
    })
    .expect(201);
  await call('post', `records/${result.body.id}/decision`)
    .send({decision: 'APPROVED'})
    .expect(403);
  await call('post', `records/${result.body.id}/decision`, 'ADMIN', 'admin')
    .send({decision: 'APPROVED'})
    .expect(200);
  expect(
    Number(
      (await db.query(`SELECT storage_limit_gb FROM users WHERE id='customer'`))
        .rows[0].storage_limit_gb,
    ),
  ).toBe(42);
  await call('post', `records/${result.body.id}/decision`, 'ADMIN', 'reviewer')
    .send({decision: 'APPROVED'})
    .expect(409);
});
test('self approval is refused and leaves account data unchanged', async () => {
  const result = await call('post', 'records', 'ADMIN', 'admin')
    .send({
      kind: 'review',
      payload: {
        action: 'quota',
        userId: 'customer',
        quotaGb: 75,
        note: 'Request by administrator',
      },
    })
    .expect(201);
  await call('post', `records/${result.body.id}/decision`, 'ADMIN', 'admin')
    .send({decision: 'APPROVED'})
    .expect(403);
  expect(
    Number(
      (await db.query(`SELECT storage_limit_gb FROM users WHERE id='customer'`))
        .rows[0].storage_limit_gb,
    ),
  ).toBe(42);
});
test('restore requests require completed identity verification', async () => {
  await call('post', 'records')
    .send({
      kind: 'review',
      payload: {action: 'restore', userId: 'customer', note: 'Please restore'},
    })
    .expect(400);
});
test('case updates are persisted and customer email stays masked', async () => {
  await call('patch', 'cases/case-1').send({status: 'RESOLVED'}).expect(200);
  const result = await call('get', 'cases?id=case-1').expect(200);
  expect(result.body.cases[0].status).toBe('RESOLVED');
  expect(result.body.cases[0].customer).toBe('p***@example.invalid');
  expect(result.body.cases[0]).not.toHaveProperty('email');
});
test('message drafts persist per owner and review submissions enter the shared queue', async () => {
  await call('post', 'records')
    .send({kind: 'draft', payload: {subject: 'First', message: 'Hello'}})
    .expect(201);
  await call('post', 'records')
    .send({
      kind: 'draft',
      payload: {subject: 'Updated', message: 'Saved server draft'},
    })
    .expect(201);
  const own = await call('get', 'summary').expect(200);
  expect(own.body.records.filter(row => row.kind === 'draft')).toHaveLength(1);
  expect(
    own.body.records.find(row => row.kind === 'draft').payload.subject,
  ).toBe('Updated');
  const other = await call('get', 'summary', 'ADMIN', 'admin').expect(200);
  expect(other.body.records.some(row => row.kind === 'draft')).toBe(false);
  const review = await call('post', 'records')
    .send({
      kind: 'message_review',
      payload: {
        subject: 'Customer update',
        message: 'Ready for supervisor review',
      },
    })
    .expect(201);
  expect(review.body.status).toBe('PENDING');
});
test('shared handoff notes and incident lifecycle are persisted', async () => {
  await call('post', 'records')
    .send({
      kind: 'handoff',
      payload: {title: 'Next shift', note: 'Follow up case-1; owner: Support'},
    })
    .expect(201);
  await call('post', 'records')
    .send({
      kind: 'incident',
      payload: {title: 'API delay', note: 'Investigating'},
    })
    .expect(403);
  const result = await call('post', 'records', 'ADMIN', 'admin')
    .send({
      kind: 'incident',
      payload: {title: 'API delay', note: 'Investigating'},
    })
    .expect(201);
  await call('post', `records/${result.body.id}/decision`, 'ADMIN', 'admin')
    .send({decision: 'RESOLVED'})
    .expect(200);
  const summary = await call('get', 'summary').expect(200);
  expect(summary.body.records.some(row => row.kind === 'handoff')).toBe(true);
  expect(
    summary.body.records.find(row => row.id === result.body.id).status,
  ).toBe('RESOLVED');
});
test('invitation is hashed, bound to verified recipient, single use, and cannot grant privileged roles', async () => {
  await call('post', 'invitations', 'ADMIN', 'admin')
    .send({email: 'private@example.invalid', role: 'SUPER_ADMIN'})
    .expect(400);
  const invite = await call('post', 'invitations', 'ADMIN', 'admin')
    .send({email: 'private@example.invalid', role: 'STAFF'})
    .expect(201);
  const saved = (
    await db.query(
      'SELECT token_hash FROM operations_invitations WHERE id=$1',
      [invite.body.id],
    )
  ).rows[0];
  expect(saved.token_hash).not.toBe(invite.body.token);
  await call('post', 'invitations/accept', 'USER', 'other')
    .send({token: invite.body.token})
    .expect(403);
  await db.query(`UPDATE users SET email_verified=false WHERE id='customer'`);
  await call('post', 'invitations/accept', 'USER', 'customer')
    .send({token: invite.body.token})
    .expect(403);
  await db.query(`UPDATE users SET email_verified=true WHERE id='customer'`);
  await call('post', 'invitations/accept', 'USER', 'customer')
    .send({token: invite.body.token})
    .expect(200);
  await call('post', 'invitations/accept', 'STAFF', 'customer')
    .send({token: invite.body.token})
    .expect(403);
});
test('policy switches are validated and enforced on sharing and uploads', async () => {
  await call('put', 'policies', 'ADMIN', 'admin')
    .send({
      maintenance: false,
      uploadsEnabled: false,
      sharingEnabled: false,
      retentionDays: 365,
    })
    .expect(200);
  const policyApp = express();
  policyApp.use(operationalPolicy(db));
  policyApp.use((_req, res) => res.json({ok: true}));
  await request(policyApp).post('/secure-files/upload').expect(503);
  await request(policyApp).patch('/secure-files/file-1/share').expect(403);
  await request(policyApp).post('/secure-sharing').expect(403);
  await request(policyApp).get('/secure-files').expect(200);
  await request(policyApp).post('/secure-files/folders').expect(200);
  await call('put', 'policies', 'ADMIN', 'admin')
    .send({
      maintenance: true,
      uploadsEnabled: true,
      sharingEnabled: true,
      retentionDays: 365,
    })
    .expect(200);
  await request(policyApp).patch('/devices/test').expect(503);
  await request(policyApp).get('/devices').expect(200);
  await call('put', 'policies', 'ADMIN', 'admin')
    .send({
      maintenance: 'yes',
      uploadsEnabled: true,
      sharingEnabled: true,
      retentionDays: 365,
    })
    .expect(400);
});

describe('users and teams directory', () => {
  test('staff cannot read the directory or create teams', async () => {
    expect((await call('get', 'directory', 'STAFF')).status).toBe(403);
    expect(
      (await call('post', 'teams', 'STAFF').send({name: 'Support'})).status,
    ).toBe(403);
  });

  test('admin creates a team, assigns a user and sees it in the directory', async () => {
    const created = await call('post', 'teams', 'ADMIN', 'admin').send({
      name: 'Support Team',
    });
    expect(created.status).toBe(201);
    expect(
      (await call('post', 'teams', 'ADMIN', 'admin').send({name: 'support team'}))
        .status,
    ).toBe(409);

    const assign = await call('patch', 'users/customer', 'ADMIN', 'admin').send({
      action: 'team',
      value: created.body.id,
    });
    expect(assign.status).toBe(200);

    const directory = await call('get', 'directory', 'ADMIN', 'admin');
    expect(directory.status).toBe(200);
    const customer = directory.body.users.find(user => user.id === 'customer');
    expect(customer.team).toBe('Support Team');
    expect(
      directory.body.teams.find(team => team.id === created.body.id).members,
    ).toBe(1);

    const unassign = await call('patch', 'users/customer', 'ADMIN', 'admin').send({
      action: 'team',
      value: null,
    });
    expect(unassign.status).toBe(200);
    expect(
      (await call('patch', 'users/customer', 'ADMIN', 'admin').send({
        action: 'team',
        value: 'missing-team',
      })).status,
    ).toBe(400);
  });
});

describe('files and sharing governance', () => {
  beforeAll(async () => {
    await db.query(`CREATE TABLE "SecureFile"(id TEXT PRIMARY KEY,"userId" TEXT,name TEXT,folder TEXT,"mimeType" TEXT,"sizeBytes" INT,"ownerName" TEXT,sensitivity TEXT DEFAULT 'PRIVATE',status TEXT DEFAULT 'ACTIVE',scanned BOOLEAN DEFAULT false,shared BOOLEAN DEFAULT false,"createdAt" TIMESTAMP DEFAULT NOW(),"updatedAt" TIMESTAMP DEFAULT NOW());
    CREATE TABLE "SecureShare"(id TEXT PRIMARY KEY,"resourceName" TEXT,"recipientEmail" TEXT,"accessPolicy" TEXT,status TEXT DEFAULT 'ACTIVE',"expiresAt" TIMESTAMP,"downloadAllowed" BOOLEAN DEFAULT false,"otpRequired" BOOLEAN DEFAULT false,"createdById" TEXT,"createdAt" TIMESTAMP DEFAULT NOW(),"updatedAt" TIMESTAMP DEFAULT NOW(),"accessCount" INT DEFAULT 0);
    CREATE TABLE "FileActivityLog"(id TEXT PRIMARY KEY,"userId" TEXT,"fileId" TEXT,"actorName" TEXT,action TEXT,metadata JSONB,"createdAt" TIMESTAMP DEFAULT NOW());
    INSERT INTO "SecureFile"(id,"userId",name,folder,"mimeType","sizeBytes","ownerName",scanned,shared) VALUES
      ('f1','customer','Roadmap.pdf','Product','application/pdf',4200000,'Customer',true,true),
      ('f2','customer','Budget.xlsx','Finance','application/vnd.ms-excel',3400000,'Customer',false,false);
    INSERT INTO "SecureShare"(id,"resourceName","recipientEmail","accessPolicy",status,"expiresAt","downloadAllowed","createdById") VALUES
      ('s1','Roadmap.pdf','','View only',  'ACTIVE', NOW()+INTERVAL '5 days', true, 'customer');`);
  });

  test('overview flags public links and masks owners for staff', async () => {
    const staff = await call('get', 'files-overview', 'STAFF', 'staff');
    expect(staff.status).toBe(200);
    expect(staff.body.kpis).toMatchObject({files: 2, sharedLinks: 1, publicLinks: 1, riskyLinks: 1, quarantine: 0});
    const roadmap = staff.body.files.find(file => file.name === 'Roadmap.pdf');
    expect(roadmap).toMatchObject({scope: 'Public Link', risky: true, scan: 'Clean', type: 'PDF'});
    expect(roadmap.owner).not.toContain('private@');
    expect(staff.body.files.find(file => file.name === 'Budget.xlsx').scan).toBe('Pending');
    const admin = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(admin.body.admin).toBe(true);
  });

  test('only administrators can quarantine, release and revoke', async () => {
    expect((await call('patch', 'files/f2', 'STAFF').send({action: 'quarantine'})).status).toBe(403);
    expect((await call('patch', 'files/f2', 'ADMIN', 'admin').send({action: 'quarantine'})).status).toBe(200);
    expect((await call('patch', 'files/f2', 'ADMIN', 'admin').send({action: 'quarantine'})).status).toBe(409);
    let overview = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(overview.body.kpis.quarantine).toBe(1);
    expect(overview.body.files.find(file => file.id === 'f2').scan).toBe('Quarantined');
    expect((await call('patch', 'files/f2', 'ADMIN', 'admin').send({action: 'release'})).status).toBe(200);
    expect((await call('patch', 'shares/s1', 'STAFF').send({action: 'revoke'})).status).toBe(403);
    expect((await call('patch', 'shares/s1', 'ADMIN', 'admin').send({action: 'revoke'})).status).toBe(200);
    overview = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(overview.body.kpis.publicLinks).toBe(0);
  });

  test('policy changes need approval from another administrator', async () => {
    const request = await call('post', 'records', 'ADMIN', 'admin').send({
      kind: 'policy_change',
      payload: {changes: {allowPublicLinks: true, linkExpiryDays: 14}, note: 'Partner onboarding'},
    });
    expect(request.status).toBe(201);
    expect((await call('post', 'records', 'ADMIN', 'admin').send({kind: 'policy_change', payload: {changes: {linkExpiryDays: 5}, note: 'x'}})).status).toBe(400);
    expect((await call('post', 'records', 'STAFF').send({kind: 'policy_change', payload: {changes: {legalHold: true}, note: 'x'}})).status).toBe(403);

    let overview = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(overview.body.policy.allowPublicLinks).toBe(false);
    expect(overview.body.pending).toHaveLength(1);

    const self = await call('post', `records/${request.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'});
    expect(self.status).toBe(403);
    const approved = await call('post', `records/${request.body.id}/decision`, 'ADMIN', 'reviewer').send({decision: 'APPROVED'});
    expect(approved.status).toBe(200);

    overview = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(overview.body.policy).toMatchObject({allowPublicLinks: true, linkExpiryDays: 14, retentionYears: 3});
    expect(overview.body.pending).toHaveLength(0);
    expect(overview.body.audit.some(entry => /approved/i.test(entry.action))).toBe(true);
  });
});

describe('storage and plans', () => {
  beforeAll(async () => {
    await db.query(`ALTER TABLE plans ADD COLUMN price_cents INT DEFAULT 0, ADD COLUMN storage_gb INT DEFAULT 3, ADD COLUMN device_limit INT, ADD COLUMN recovery_case_limit INT, ADD COLUMN evidence_export_level TEXT DEFAULT 'Basic', ADD COLUMN is_active BOOLEAN DEFAULT true;
    UPDATE plans SET price_cents=2999,storage_gb=20,device_limit=25,recovery_case_limit=25 WHERE id='pro';
    UPDATE plans SET price_cents=0,storage_gb=3,device_limit=1,recovery_case_limit=1 WHERE id='free';
    UPDATE users SET storage_limit_gb=0.0072 WHERE id='customer';`);
  });

  test('is limited to administrators', async () => {
    expect((await call('get', 'storage-overview', 'STAFF')).status).toBe(403);
  });

  test('reports capacity, near-limit accounts, trend and forecast', async () => {
    const res = await call('get', 'storage-overview?days=7&forecast=30', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.rangeDays).toBe(7);
    expect(res.body.series).toHaveLength(7);
    expect(res.body.kpis.usedBytes).toBe(7600000);
    expect(res.body.kpis.nearLimit).toBe(1);
    expect(res.body.alerts[0]).toMatchObject({severity: 'Critical', plan: 'free'});
    expect(res.body.alerts[0].email).toContain('***');
    const last = res.body.series.at(-1);
    expect(last.user + last.shared + last.backups + last.other).toBe(7600000);
    expect(res.body.forecast.days).toBe(30);
    expect(res.body.plans.find(plan => plan.id === 'free').accounts).toBeGreaterThan(0);
    expect(res.body.policy).toMatchObject({defaultPlan: 'free', deletedRetentionDays: 30});
  });

  test('plan and global policy changes need another administrator', async () => {
    const plan = await call('post', 'records', 'ADMIN', 'admin').send({
      kind: 'policy_change',
      payload: {scope: 'plan', planId: 'pro', changes: {storageGb: 25}, note: 'Raise Pro quota'},
    });
    expect(plan.status).toBe(201);
    const policy = await call('post', 'records', 'ADMIN', 'admin').send({
      kind: 'policy_change',
      payload: {scope: 'storage', changes: {maxFileSizeMb: 500, deletedRetentionDays: 14}, note: 'Longer uploads'},
    });
    expect(policy.status).toBe(201);
    expect(
      (await call('post', 'records', 'ADMIN', 'admin').send({kind: 'policy_change', payload: {scope: 'plan', planId: 'pro', changes: {storageGb: -1}, note: 'x'}})).status,
    ).toBe(400);
    expect(
      (await call('post', 'records', 'ADMIN', 'admin').send({kind: 'policy_change', payload: {scope: 'storage', changes: {maxFileSizeMb: 7}, note: 'x'}})).status,
    ).toBe(400);

    let overview = await call('get', 'storage-overview', 'ADMIN', 'admin');
    expect(overview.body.pending).toHaveLength(2);
    expect(overview.body.plans.find(item => item.id === 'pro').storageGb).toBe(20);
    expect((await call('post', `records/${plan.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(403);

    for (const id of [plan.body.id, policy.body.id])
      expect((await call('post', `records/${id}/decision`, 'ADMIN', 'reviewer').send({decision: 'APPROVED'})).status).toBe(200);
    overview = await call('get', 'storage-overview', 'ADMIN', 'admin');
    expect(overview.body.plans.find(item => item.id === 'pro').storageGb).toBe(25);
    expect(overview.body.policy).toMatchObject({maxFileSizeMb: 500, deletedRetentionDays: 14, defaultPlan: 'free'});
    expect(overview.body.pending).toHaveLength(0);
    // Files-policy pending list must not include storage-scoped requests.
    const files = await call('get', 'files-overview', 'ADMIN', 'admin');
    expect(files.body.pending).toHaveLength(0);
  });
});

describe('security center', () => {
  beforeAll(async () => {
    await db.query(`CREATE TABLE device_audit_logs(id TEXT PRIMARY KEY,"userId" TEXT,"deviceId" TEXT,action TEXT,severity TEXT,"ipAddress" TEXT,metadata JSONB,"createdAt" TIMESTAMP DEFAULT NOW());
    INSERT INTO device_audit_logs(id,"userId",action,severity,"ipAddress") VALUES
      ('a1','customer','DEVICE_LOCK_QUEUED','WARNING','203.0.113.9'),
      ('a2','customer','BACKUP_TAMPER_DETECTED','CRITICAL','203.0.113.10'),
      ('a3','customer','MOBILE_DEVICE_REGISTERED','INFO',NULL),
      ('a4','customer','MOBILE_LOCATION_HEARTBEAT_RECEIVED','INFO',NULL);
    CREATE TABLE user_mfa_settings(user_id TEXT PRIMARY KEY,enabled BOOLEAN);
    INSERT INTO user_mfa_settings VALUES('admin',true),('staff',true);
    ALTER TABLE auth_sessions ADD COLUMN reuse_detected_at TIMESTAMP, ADD COLUMN ip_address TEXT;
    INSERT INTO auth_sessions(id,"userId",expires_at,reuse_detected_at,ip_address) VALUES('session-reuse','customer',NOW()+INTERVAL '1 day',NOW(),'198.51.100.7');
    ALTER TABLE "SecureFile" ADD COLUMN encrypted BOOLEAN DEFAULT true;
    UPDATE "SecureFile" SET scanned=true;
    UPDATE "SecureFile" SET status='QUARANTINED' WHERE id='f2';`);
  });

  test('is limited to administrators', async () => {
    expect((await call('get', 'security-overview', 'STAFF')).status).toBe(403);
    expect((await call('patch', 'security-alerts', 'STAFF').send({key: 'audit:a1', status: 'RESOLVED'})).status).toBe(403);
  });

  test('summarises alerts, identity protection and threats', async () => {
    const res = await call('get', 'security-overview?days=7', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.series).toHaveLength(7);
    // warning + critical audit events, the reused session and the quarantined file; heartbeat and INFO excluded
    expect(res.body.alerts.map(alert => alert.key).sort()).toEqual(['audit:a1', 'audit:a2', 'file:f2', 'session:session-reuse']);
    expect(res.body.kpis).toMatchObject({openAlerts: 4, riskySignIns: 1, mfaUsers: 2});
    expect(res.body.threats).toMatchObject({signIns: 1, malware: 1, downloads: null});
    expect(res.body.identity.privileged).toBeGreaterThanOrEqual(3);
    const today = res.body.series.at(-1);
    expect(today.critical).toBeGreaterThanOrEqual(1);
    expect(today.info).toBe(1);
    expect(res.body.policies.map(policy => policy.key)).toEqual(['password', 'links', 'encryption', 'dlp']);
  });

  test('alert status changes are validated and audited', async () => {
    expect((await call('patch', 'security-alerts', 'ADMIN', 'admin').send({key: 'bad key', status: 'RESOLVED'})).status).toBe(400);
    expect((await call('patch', 'security-alerts', 'ADMIN', 'admin').send({key: 'audit:a1', status: 'DONE'})).status).toBe(400);
    expect((await call('patch', 'security-alerts', 'ADMIN', 'admin').send({key: 'audit:a1', status: 'INVESTIGATING'})).status).toBe(200);
    expect((await call('patch', 'security-alerts', 'ADMIN', 'admin').send({key: 'audit:a2', status: 'RESOLVED'})).status).toBe(200);
    const res = await call('get', 'security-overview?days=7', 'ADMIN', 'admin');
    expect(res.body.alerts.find(alert => alert.key === 'audit:a1').status).toBe('INVESTIGATING');
    expect(res.body.alerts.find(alert => alert.key === 'audit:a2').status).toBe('RESOLVED');
    expect(res.body.kpis.openAlerts).toBe(3);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /Security alert resolved/.test(entry.action))).toBe(true);
  });
});

describe('devices and sessions', () => {
  beforeAll(async () => {
    await db.query(`CREATE TABLE devices(id TEXT PRIMARY KEY,"userId" TEXT,name TEXT,type TEXT,model TEXT,platform TEXT,status TEXT,trust_status TEXT,os_family TEXT,os_version TEXT,"lastSeenAt" TIMESTAMP,last_heartbeat_at TIMESTAMP,"createdAt" TIMESTAMP DEFAULT NOW(),"updatedAt" TIMESTAMP DEFAULT NOW());
    CREATE TABLE device_locations(id TEXT PRIMARY KEY,"deviceId" TEXT,"recordedAt" TIMESTAMP DEFAULT NOW(),city TEXT,country TEXT,address TEXT);
    INSERT INTO devices(id,"userId",name,type,model,status,trust_status,os_family,os_version,"lastSeenAt") VALUES
      ('d1','customer','Pixel 8','PHONE','Pixel','ONLINE','trusted','Android','14',NOW()),
      ('d2','customer','Old tablet','TABLET','Tab','OFFLINE','pending_verification',NULL,NULL,NULL),
      ('d3','staff','Staff laptop','LAPTOP','XPS','LOCKED','untrusted','Windows','11',NOW());
    INSERT INTO device_locations(id,"deviceId",city,country) VALUES('l1','d1','Austin','US');
    ALTER TABLE auth_sessions ADD COLUMN user_agent TEXT, ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMP;
    INSERT INTO auth_sessions(id,"userId",expires_at,last_used_at,user_agent,mfa_verified_at) VALUES
      ('session-browser','customer',NOW()+INTERVAL '1 day',NOW(),'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36',NOW()),
      ('session-staff','staff',NOW()+INTERVAL '1 day',NOW(),'okhttp/4.12.0',NULL),
      ('session-admin','admin',NOW()+INTERVAL '1 day',NOW(),'curl/8.0',NOW());`);
  });

  test('is limited to administrators', async () => {
    expect((await call('get', 'devices-overview', 'STAFF')).status).toBe(403);
    expect((await call('patch', 'devices/d2', 'STAFF').send({action: 'trust'})).status).toBe(403);
    expect((await call('post', 'devices/revoke-sessions', 'STAFF').send({deviceIds: ['d1']})).status).toBe(403);
  });

  test('lists devices with trust, location and session risk', async () => {
    const res = await call('get', 'devices-overview?days=7', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.kpis).toMatchObject({devices: 3, untrusted: 2});
    expect(res.body.devices.find(d => d.id === 'd1')).toMatchObject({trust: 'Trusted', platform: 'Android 14', location: 'Austin, US', status: 'Online'});
    expect(res.body.devices.find(d => d.id === 'd2')).toMatchObject({trust: 'Pending', platform: 'TABLET'});
    expect(res.body.series).toHaveLength(7);
    const reasons = Object.fromEntries(res.body.riskSessions.map(s => [s.id, s.reason]));
    expect(reasons['session-reuse']).toBe('Refresh token reuse detected');
    expect(reasons['session-staff']).toBe('Privileged account without MFA');
    expect(reasons['session-admin']).toBeUndefined();
    expect(res.body.sessions.find(s => s.id === 'session-browser').client).toBe('Chrome on Windows');
    expect(res.body.policy).toMatchObject({idleTimeoutMinutes: 30, maxSessionsPerUser: 10});
  });

  test('trust changes and bulk session revocation are audited', async () => {
    expect((await call('patch', 'devices/d2', 'ADMIN', 'admin').send({action: 'bogus'})).status).toBe(400);
    expect((await call('patch', 'devices/missing', 'ADMIN', 'admin').send({action: 'trust'})).status).toBe(404);
    expect((await call('patch', 'devices/d2', 'ADMIN', 'admin').send({action: 'trust'})).status).toBe(200);
    let res = await call('get', 'devices-overview', 'ADMIN', 'admin');
    expect(res.body.devices.find(d => d.id === 'd2').trust).toBe('Trusted');

    expect((await call('post', 'devices/revoke-sessions', 'ADMIN', 'admin').send({deviceIds: []})).status).toBe(400);
    const revoke = await call('post', 'devices/revoke-sessions', 'ADMIN', 'admin').send({deviceIds: ['d3']});
    expect(revoke.status).toBe(200);
    expect(revoke.body.revoked).toBe(1);
    res = await call('get', 'devices-overview', 'ADMIN', 'admin');
    expect(res.body.sessions.some(s => s.id === 'session-staff')).toBe(false);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /Sessions revoked for devices/.test(entry.action))).toBe(true);
  });

  test('session policy changes need another administrator', async () => {
    const request = await call('post', 'records', 'ADMIN', 'admin').send({
      kind: 'policy_change',
      payload: {scope: 'session', changes: {idleTimeoutMinutes: 15, requireTrustedDevices: true}, note: 'Tighten access'},
    });
    expect(request.status).toBe(201);
    expect((await call('post', 'records', 'ADMIN', 'admin').send({kind: 'policy_change', payload: {scope: 'session', changes: {idleTimeoutMinutes: 7}, note: 'x'}})).status).toBe(400);
    let res = await call('get', 'devices-overview', 'ADMIN', 'admin');
    expect(res.body.pending).toHaveLength(1);
    expect(res.body.policy.idleTimeoutMinutes).toBe(30);
    expect((await call('post', `records/${request.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(403);
    expect((await call('post', `records/${request.body.id}/decision`, 'ADMIN', 'reviewer').send({decision: 'APPROVED'})).status).toBe(200);
    res = await call('get', 'devices-overview', 'ADMIN', 'admin');
    expect(res.body.policy).toMatchObject({idleTimeoutMinutes: 15, requireTrustedDevices: true, maxSessionsPerUser: 10});
    expect(res.body.pending).toHaveLength(0);
  });
});

describe('billing and revenue', () => {
  const inDays = days => new Date(Date.now() + days * 86400000).toISOString();
  beforeAll(async () => {
    await db.query(`CREATE TABLE subscriptions(id TEXT PRIMARY KEY,user_id TEXT,plan_id TEXT,provider TEXT,status TEXT,current_period_start TIMESTAMP,current_period_end TIMESTAMP,created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT NOW());`);
    await db.query(
      `INSERT INTO subscriptions(id,user_id,plan_id,status,current_period_start,current_period_end,created_at) VALUES
        ('sub-live','customer','pro','active',$1,$2,$3),
        ('sub-lapsed','staff','pro','active',$4,$5,$6),
        ('sub-free','admin','free','active',$1,$2,$3)`,
      [inDays(-10), inDays(20), inDays(-40), inDays(-70), inDays(-40), inDays(-80)],
    );
  });

  test('is limited to administrators', async () => {
    expect((await call('get', 'billing-overview', 'STAFF')).status).toBe(403);
    expect((await call('post', 'invoices', 'STAFF').send({})).status).toBe(403);
  });

  test('derives recurring revenue and lapsed subscriptions from subscription records', async () => {
    const res = await call('get', 'billing-overview?months=6', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.series).toHaveLength(6);
    expect(res.body.kpis).toMatchObject({mrrCents: 2999, activeSubscriptions: 2, lapsedSubscriptions: 1, pastDue: 1});
    expect(res.body.planRevenue.find(plan => plan.id === 'pro').mrrCents).toBe(2999);
    expect(res.body.nextRun.subscriptions).toBe(2);
    expect(res.body.series.at(-1).mrrCents).toBeGreaterThanOrEqual(2999);
  });

  test('creates, validates and settles invoices', async () => {
    const bad = body => call('post', 'invoices', 'ADMIN', 'admin').send({userId: 'customer', amountCents: 2999, dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), ...body});
    expect((await bad({amountCents: 0})).status).toBe(400);
    expect((await bad({amountCents: 12.5})).status).toBe(400);
    expect((await bad({dueDate: 'tomorrow'})).status).toBe(400);
    expect((await bad({userId: 'nobody'})).status).toBe(404);
    expect((await bad({planId: 'nope'})).status).toBe(400);

    const due = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const first = await call('post', 'invoices', 'ADMIN', 'admin').send({userId: 'customer', planId: 'pro', amountCents: 2999, dueDate: due, description: 'Pro plan'});
    expect(first.status).toBe(201);
    expect(first.body.number).toMatch(/^INV-\d{4}-\d{5}$/);
    const second = await call('post', 'invoices', 'ADMIN', 'admin').send({userId: 'customer', planId: 'pro', amountCents: 5000, dueDate: due});
    expect(second.body.number).not.toBe(first.body.number);

    expect((await call('patch', `invoices/${first.body.id}`, 'ADMIN', 'admin').send({action: 'bogus'})).status).toBe(400);
    expect((await call('patch', `invoices/${first.body.id}`, 'ADMIN', 'admin').send({action: 'approve_refund'})).status).toBe(409);
    expect((await call('patch', `invoices/${first.body.id}`, 'ADMIN', 'admin').send({action: 'mark_paid'})).status).toBe(200);
    expect((await call('patch', `invoices/${first.body.id}`, 'ADMIN', 'admin').send({action: 'mark_paid'})).status).toBe(409);
    expect((await call('patch', `invoices/${second.body.id}`, 'ADMIN', 'admin').send({action: 'mark_failed'})).status).toBe(200);

    const res = await call('get', 'billing-overview', 'ADMIN', 'admin');
    expect(res.body.kpis.collectedCents).toBe(2999);
    expect(res.body.health).toMatchObject({total: 2, paid: 1, failed: 1});
    expect(res.body.exceptions.map(item => item.status)).toEqual(['FAILED']);
    expect(res.body.series.at(-1).paymentsCents).toBe(2999);
    expect(res.body.planRevenue.find(plan => plan.id === 'pro').collectedCents).toBe(2999);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /Invoice marked paid/.test(entry.action))).toBe(true);
  });

  test('overdue is derived and refunds need a second administrator', async () => {
    const overdue = await call('post', 'invoices', 'ADMIN', 'admin').send({userId: 'customer', amountCents: 1000, dueDate: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)});
    let res = await call('get', 'billing-overview', 'ADMIN', 'admin');
    expect(res.body.invoices.find(item => item.id === overdue.body.id).status).toBe('OVERDUE');
    expect(res.body.kpis.overdueInvoices).toBe(1);
    expect((await call('patch', `invoices/${overdue.body.id}`, 'ADMIN', 'admin').send({action: 'void'})).status).toBe(200);

    const paid = res.body.invoices.find(item => item.status === 'PAID');
    expect((await call('patch', `invoices/${paid.id}`, 'ADMIN', 'admin').send({action: 'request_refund'})).status).toBe(200);
    expect((await call('patch', `invoices/${paid.id}`, 'ADMIN', 'admin').send({action: 'approve_refund'})).status).toBe(403);
    expect((await call('patch', `invoices/${paid.id}`, 'ADMIN', 'reviewer').send({action: 'approve_refund'})).status).toBe(200);
    res = await call('get', 'billing-overview', 'ADMIN', 'admin');
    expect(res.body.invoices.find(item => item.id === paid.id).status).toBe('REFUNDED');
    expect(res.body.kpis.collectedCents).toBe(0);
  });
});

describe('support tickets', () => {
  let created;
  beforeAll(async () => {
    await db.query(
      `INSERT INTO support_tickets(id,user_id,subject,message,priority,status,category,created_at,updated_at) VALUES
        ('old-1','customer','Stale ticket','Nobody answered','high','open','Billing & Plans',NOW()-INTERVAL '3 days',NOW()-INTERVAL '3 days'),
        ('done-1','customer','Done ticket','Fixed','standard','RESOLVED','Account Access',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day')`,
    );
  });

  test('lists tickets with derived SLA state and masked customers for staff', async () => {
    const res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    const stale = res.body.tickets.find(ticket => ticket.id === 'old-1');
    expect(stale).toMatchObject({priority: 'High', overdue: true, resolved: false});
    expect(stale.customer).toContain('***');
    expect(stale.customerEmail).toBeNull();
    expect(res.body.tickets.find(ticket => ticket.id === 'done-1')).toMatchObject({resolved: true, priority: 'Medium'});
    expect(res.body.kpis.open).toBeGreaterThanOrEqual(1);
    expect(res.body.slaMonitor.overdue).toBeGreaterThanOrEqual(1);
    expect(res.body.accounts).toEqual([]);
    expect(res.body.agents.some(agent => agent.id === 'staff')).toBe(true);
    const admin = await call('get', 'support-overview', 'ADMIN', 'admin');
    expect(admin.body.accounts.length).toBeGreaterThan(0);
    expect(admin.body.tickets.find(ticket => ticket.id === 'old-1').customerEmail).toContain('@');
  });

  test('creates, assigns, replies to and escalates a ticket', async () => {
    const ticket = body => call('post', 'tickets', 'STAFF', 'staff').send({userId: 'customer', subject: 'Cannot sync', message: 'Sync is stuck', category: 'Sync & Backup', priority: 'MEDIUM', ...body});
    expect((await ticket({subject: ''})).status).toBe(400);
    expect((await ticket({priority: 'URGENT'})).status).toBe(400);
    expect((await ticket({userId: 'nobody'})).status).toBe(404);
    created = await ticket({});
    expect(created.status).toBe(201);
    expect(created.body.no).toBeGreaterThan(0);

    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'assign', assigneeId: 'database'})).status).toBe(400);
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'assign', assigneeId: 'staff'})).status).toBe(200);
    let res = await call('get', 'support-overview', 'STAFF', 'staff');
    let row = res.body.tickets.find(item => item.id === created.body.id);
    expect(row).toMatchObject({assigneeId: 'staff', status: 'IN_PROGRESS', firstResponseAt: null});
    expect(res.body.agents.find(agent => agent.id === 'staff').openCases).toBe(1);

    expect((await call('post', `tickets/${created.body.id}/replies`, 'STAFF', 'staff').send({body: ''})).status).toBe(400);
    expect((await call('post', `tickets/${created.body.id}/replies`, 'STAFF', 'staff').send({body: 'Checking logs', internal: true})).status).toBe(201);
    res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.body.tickets.find(item => item.id === created.body.id).firstResponseAt).toBeNull();
    expect((await call('post', `tickets/${created.body.id}/replies`, 'STAFF', 'staff').send({body: 'We are looking into it'})).status).toBe(201);
    res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.body.tickets.find(item => item.id === created.body.id).firstResponseAt).not.toBeNull();
    expect(res.body.slaMonitor.firstTotal).toBeGreaterThanOrEqual(1);

    const detail = await call('get', `tickets/${created.body.id}`, 'STAFF', 'staff');
    expect(detail.body.replies.map(reply => [reply.body, reply.internal])).toEqual([['Checking logs', true], ['We are looking into it', false]]);

    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'escalate', reason: ''})).status).toBe(400);
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'escalate', reason: 'Customer impact - critical data'})).status).toBe(200);
    res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.body.tickets.find(item => item.id === created.body.id)).toMatchObject({escalated: true, priority: 'High'});
    expect(res.body.escalations[0]).toMatchObject({id: created.body.id, escalationReason: 'Customer impact - critical data'});
    expect(res.body.counts.escalated).toBe(1);
  });

  test('resolving closes the loop and reopening clears it', async () => {
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'status', status: 'DONE'})).status).toBe(400);
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'status', status: 'RESOLVED'})).status).toBe(200);
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'assign', assigneeId: 'staff'})).status).toBe(409);
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'escalate', reason: 'again'})).status).toBe(409);
    let res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.body.tickets.find(item => item.id === created.body.id)).toMatchObject({resolved: true, escalated: false});
    expect((await call('patch', `tickets/${created.body.id}`, 'STAFF', 'staff').send({action: 'status', status: 'OPEN'})).status).toBe(200);
    res = await call('get', 'support-overview', 'STAFF', 'staff');
    expect(res.body.tickets.find(item => item.id === created.body.id).resolved).toBe(false);
    expect((await call('patch', 'tickets/missing', 'STAFF', 'staff').send({action: 'status', status: 'OPEN'})).status).toBe(404);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /Ticket escalated/.test(entry.action))).toBe(true);
  });
});

describe('audit logs', () => {
  beforeAll(async () => {
    await db.query(`ALTER TABLE "FileActivityLog" ADD COLUMN result TEXT DEFAULT 'SUCCESS', ADD COLUMN "ipAddress" TEXT, ADD COLUMN device TEXT;
    ALTER TABLE device_audit_logs ADD COLUMN "userAgent" TEXT;
    INSERT INTO "FileActivityLog"(id,"userId","fileId","actorName",action,result,"ipAddress",device,"createdAt") VALUES
      ('al1','customer','f1','Customer','FILE_DELETED','SUCCESS','203.0.113.5','Web (Chrome)',NOW()),
      ('al2','customer','f1','Customer','SECURE_SHARE_CREATED','FAILURE','203.0.113.6','Web (Edge)',NOW()-INTERVAL '2 hours');
    INSERT INTO device_audit_logs(id,"userId",action,severity,"ipAddress","userAgent","createdAt") VALUES
      ('ad1','customer','MFA_CHALLENGE_FAILED','WARNING','198.51.100.9','Mozilla/5.0 Chrome/120 Safari/537.36',NOW()),
      ('ad2','customer','MOBILE_LOCATION_HEARTBEAT_RECEIVED','INFO',NULL,NULL,NOW());`);
  });

  test('is limited to administrators and validates filters', async () => {
    expect((await call('get', 'audit-logs', 'STAFF')).status).toBe(403);
    expect((await call('get', 'audit-logs?days=2', 'ADMIN', 'admin')).status).toBe(400);
    expect((await call('post', 'audit-saved', 'STAFF').send({name: 'x', filters: {}})).status).toBe(403);
  });

  test('merges, classifies and filters events', async () => {
    const all = await call('get', 'audit-logs?days=7&size=100', 'ADMIN', 'admin');
    expect(all.status).toBe(200);
    const ids = all.body.events.map(event => event.id);
    expect(ids).toEqual(expect.arrayContaining(['file:al1', 'file:al2', 'device:ad1']));
    expect(ids).not.toContain('device:ad2');
    expect(all.body.events.some(event => event.id.startsWith('admin:'))).toBe(true);
    const mfa = all.body.events.find(event => event.id === 'device:ad1');
    expect(mfa).toMatchObject({type: 'Security', severity: 'Warning', result: 'Failed', source: 'Chrome', ip: '198.51.100.9'});
    expect(all.body.events.find(event => event.id === 'file:al2')).toMatchObject({result: 'Failed', source: 'Web (Edge)'});
    expect(all.body.events.find(event => event.id === 'file:al1')).toMatchObject({severity: 'Warning', target: 'Roadmap.pdf'});
    expect(all.body.kpis.eventsToday.value).toBeGreaterThan(3);
    expect(all.body.kpis.flagged.value).toBeGreaterThanOrEqual(2);
    expect(all.body.series).toHaveLength(7);
    expect(all.body.series.at(-1).total).toBeGreaterThan(3);
    expect(all.body.types).toEqual(expect.arrayContaining(['File activity', 'Security', 'Admin action']));

    const failed = await call('get', 'audit-logs?result=Failed&size=100', 'ADMIN', 'admin');
    expect(failed.body.events.every(event => event.result === 'Failed')).toBe(true);
    expect(failed.body.total).toBeGreaterThanOrEqual(2);
    const typed = await call('get', 'audit-logs?type=File%20activity&size=100', 'ADMIN', 'admin');
    expect(typed.body.events.every(event => event.type === 'File activity')).toBe(true);
    const sev = await call('get', 'audit-logs?severity=Warning,Critical&size=100', 'ADMIN', 'admin');
    expect(sev.body.events.every(event => ['Warning', 'Critical'].includes(event.severity))).toBe(true);
    const search = await call('get', 'audit-logs?q=203.0.113.5&size=100', 'ADMIN', 'admin');
    expect(search.body.events.map(event => event.id)).toEqual(['file:al1']);
    const paged = await call('get', 'audit-logs?size=10&page=1', 'ADMIN', 'admin');
    expect(paged.body.page).toBe(1);
    expect(paged.body.events.length).toBeLessThanOrEqual(10);
  });

  test('admin audit entries are append-only', async () => {
    await expect(db.query(`UPDATE operations_audit SET action='tampered'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM operations_audit`)).rejects.toThrow(/append-only/);
    const count = (await db.query('SELECT count(*)::int AS n FROM operations_audit')).rows[0].n;
    expect(count).toBeGreaterThan(0);
  });

  test('saved searches and alert rules belong to their owner', async () => {
    expect((await call('post', 'audit-saved', 'ADMIN', 'admin').send({name: '', filters: {}})).status).toBe(400);
    expect((await call('post', 'audit-saved', 'ADMIN', 'admin').send({name: 'Bad', filters: {days: 3}})).status).toBe(400);
    const search = await call('post', 'audit-saved', 'ADMIN', 'admin').send({name: 'Failed events', filters: {result: 'Failed', days: 30}});
    expect(search.status).toBe(201);
    const rule = await call('post', 'audit-saved', 'ADMIN', 'admin').send({name: 'Failed alert', filters: {result: 'Failed'}, alert: true});
    expect(rule.status).toBe(201);

    const res = await call('get', 'audit-logs', 'ADMIN', 'admin');
    const savedSearch = res.body.saved.find(item => item.id === search.body.id);
    const savedRule = res.body.saved.find(item => item.id === rule.body.id);
    expect(savedSearch).toMatchObject({alert: false, matches24h: null, filters: {result: 'Failed', days: 30}});
    expect(savedRule.alert).toBe(true);
    expect(savedRule.matches24h).toBeGreaterThanOrEqual(2);
    const other = await call('get', 'audit-logs', 'ADMIN', 'reviewer');
    expect(other.body.saved).toEqual([]);
    expect((await call('delete', `audit-saved/${search.body.id}`, 'ADMIN', 'reviewer')).status).toBe(404);
    expect((await call('delete', `audit-saved/${search.body.id}`, 'ADMIN', 'admin')).status).toBe(200);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /Audit alert rule created/.test(entry.action))).toBe(true);
  });
});

describe('integrations', () => {
  let integrationApp;
  let nextOutcome = {ok: true, status: 200, error: null};
  const sent = [];
  const icall = (method, path, role = 'ADMIN', id = 'admin') =>
    request(integrationApp)[method](`/operations/${path}`).set('x-role', role).set('x-user', id);
  beforeAll(async () => {
    integrationApp = express();
    integrationApp.use(express.json());
    integrationApp.use(
      createOperationsRouter(
        db,
        (req, _res, next) => {
          const id = req.headers['x-user'] || 'admin';
          req.user = {id, email: `${id}@example.invalid`, name: id, role: req.headers['x-role'] || 'ADMIN'};
          req.auth = {userId: id, sessionId: 'current'};
          next();
        },
        {
          deliver: async (url, body, secret) => {
            sent.push({url, body: JSON.parse(body), secret});
            return nextOutcome;
          },
        },
      ),
    );
    process.env.REVENUECAT_SECRET_KEY = 'rc_secret_value';
    process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN = 'rc_hook_value';
    process.env.REVENUECAT_WEBHOOK_HMAC_SECRET = 'rc_hmac_value';
    process.env.RESEND_API_KEY = 'resend_value';
    delete process.env.PASSWORD_RESET_FROM;
    delete process.env.OBJECT_STORAGE_BUCKET;
  });
  afterAll(() => {
    ['REVENUECAT_SECRET_KEY', 'REVENUECAT_WEBHOOK_AUTH_TOKEN', 'REVENUECAT_WEBHOOK_HMAC_SECRET', 'RESEND_API_KEY'].forEach(name => delete process.env[name]);
  });

  test('is limited to administrators', async () => {
    expect((await icall('get', 'integrations-overview', 'STAFF')).status).toBe(403);
    expect((await icall('post', 'webhooks/x/test', 'STAFF')).status).toBe(403);
    expect((await icall('post', 'webhook-secret/rotate', 'STAFF').send({confirm: true})).status).toBe(403);
  });

  test('reports configuration status without exposing secret values', async () => {
    const res = await icall('get', 'integrations-overview');
    expect(res.status).toBe(200);
    const byKey = Object.fromEntries(res.body.services.map(service => [service.key, service]));
    expect(byKey.billing.status).toBe('Connected');
    expect(byKey.email.status).toBe('Needs Attention');
    expect(byKey.email.settings.find(setting => setting.name === 'PASSWORD_RESET_FROM').set).toBe(false);
    expect(byKey.storage.status).toBe('Not configured');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('rc_secret_value');
    expect(text).not.toContain('rc_hook_value');
    expect(text).not.toContain('resend_value');
    expect(res.body.signing.masked).toMatch(/^whsec_•+[a-f0-9]{4}$/);
    expect(res.body.kpis).toMatchObject({connected: 1, attention: 1});
  });

  test('sends signed test events, queues failures and retries them', async () => {
    const hook = await call('post', 'records', 'ADMIN', 'admin').send({kind: 'webhook', payload: {name: 'Slack alerts', url: 'https://hooks.example.com/services/abc/secret-path-value'}});
    expect(hook.status).toBe(201);
    let res = await icall('get', 'integrations-overview');
    expect(res.body.webhooks.find(item => item.id === hook.body.id)).toMatchObject({name: 'Slack alerts', status: 'Not tested'});
    expect(res.body.webhooks[0].endpoint).not.toContain('secret-path-value');
    expect(res.body.kpis.connected).toBe(2);

    nextOutcome = {ok: false, status: 500, error: 'HTTP 500'};
    const failed = await icall('post', `webhooks/${hook.body.id}/test`);
    expect(failed.body).toMatchObject({ok: false, status: 500});
    expect(sent[0]).toMatchObject({url: 'https://hooks.example.com/services/abc/secret-path-value'});
    expect(sent[0].body.type).toBe('test.ping');
    expect(sent[0].secret).toMatch(/^whsec_/);

    res = await icall('get', 'integrations-overview');
    expect(res.body.webhooks.find(item => item.id === hook.body.id).status).toBe('Needs Attention');
    expect(res.body.delivery).toMatchObject({total: 1, successRate: 0});
    expect(res.body.failedQueue).toHaveLength(1);
    expect(res.body.failedQueue[0]).toMatchObject({event: 'test.ping', retries: 1, canRetry: true});
    expect(res.body.kpis).toMatchObject({attention: 2, eventsToday: 1});

    nextOutcome = {ok: true, status: 200, error: null};
    const queued = res.body.failedQueue[0];
    expect((await icall('post', `deliveries/${queued.id}/retry`)).body).toMatchObject({ok: true});
    expect(sent[1].body.id).toBe(sent[0].body.id);
    res = await icall('get', 'integrations-overview');
    expect(res.body.failedQueue).toHaveLength(0);
    expect(res.body.webhooks.find(item => item.id === hook.body.id).status).toBe('Connected');
    expect(res.body.delivery.total).toBe(2);
    expect(res.body.delivery.series.reduce((sum, hour) => sum + hour.retried, 0)).toBe(1);
    expect((await icall('post', `deliveries/${queued.id}/retry`)).status).toBe(409);
    expect((await icall('post', 'webhooks/missing/test')).status).toBe(404);
    expect(res.body.activity.some(item => item.event === 'test.ping' && item.status === 'Success')).toBe(true);
  });

  test('removed endpoints cannot be retried and the signing secret rotates only on confirmation', async () => {
    const hook = await call('post', 'records', 'ADMIN', 'admin').send({kind: 'webhook', payload: {name: 'Zapier', url: 'https://hooks.example.org/catch/1'}});
    nextOutcome = {ok: false, status: null, error: 'The endpoint timed out.'};
    await icall('post', `webhooks/${hook.body.id}/test`);
    await call('delete', `webhooks/${hook.body.id}`, 'ADMIN', 'admin');
    const res = await icall('get', 'integrations-overview');
    const orphan = res.body.failedQueue.find(item => item.endpoint === 'Removed endpoint');
    expect(orphan.canRetry).toBe(false);
    expect((await icall('post', `deliveries/${orphan.id}/retry`)).status).toBe(404);

    const before = res.body.signing.masked;
    expect((await icall('post', 'webhook-secret/rotate').send({})).status).toBe(400);
    const rotated = await icall('post', 'webhook-secret/rotate').send({confirm: true});
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret).toMatch(/^whsec_[a-f0-9]{48}$/);
    const after = await icall('get', 'integrations-overview');
    expect(after.body.signing.masked).not.toBe(before);
    expect(JSON.stringify(after.body)).not.toContain(rotated.body.secret);
    const summary = await call('get', 'summary', 'ADMIN', 'admin');
    expect(summary.body.audit.some(entry => /signing secret rotated/.test(entry.action))).toBe(true);
  });
});

describe('system settings', () => {
  test('is limited to administrators', async () => {
    expect((await call('get', 'settings-overview', 'STAFF')).status).toBe(403);
    expect((await call('patch', 'system-settings', 'STAFF').send({changes: {general: {orgName: 'x'}}})).status).toBe(403);
  });

  test('returns defaults, status and the approved values from the policy stores', async () => {
    const res = await call('get', 'settings-overview', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.system).toEqual({
      general: {orgName: 'iSaveCloud', supportEmail: 'support@isavecloud.com', timezone: 'UTC', language: 'en'},
      access: {mfaRequirement: 'optional'},
      notifications: {systemUpdates: true, securityAlerts: true, weeklyReports: false},
      retention: {backupDays: 30},
    });
    expect(res.body.policies).toMatchObject({maintenance: expect.any(Boolean), uploadsEnabled: expect.any(Boolean), sharingEnabled: expect.any(Boolean)});
    expect(res.body.approved).toMatchObject({idleTimeoutMinutes: 15, linkExpiryDays: 14, deletedRetentionDays: 14});
    expect(res.body.status.database.ok).toBe(true);
    expect(res.body.status.release).toMatch(/^\d+\.\d+\.\d+/);
    expect(res.body.options.timezones.length).toBeGreaterThan(5);
    expect(res.body.options.languages.map(item => item.value)).toEqual(['en', 'es', 'fr', 'de', 'pt']);
  });

  test('validates and applies changes, recording a before and after diff', async () => {
    const patch = changes => call('patch', 'system-settings', 'ADMIN', 'admin').send({changes});
    expect((await patch({})).status).toBe(400);
    expect((await patch({general: {orgName: ''}})).status).toBe(400);
    expect((await patch({general: {supportEmail: 'not-an-email'}})).status).toBe(400);
    expect((await patch({general: {timezone: 'Mars/Base'}})).status).toBe(400);
    expect((await patch({general: {language: 'xx'}})).status).toBe(400);
    expect((await patch({access: {mfaRequirement: 'sometimes'}})).status).toBe(400);
    expect((await patch({notifications: {weeklyReports: 'yes'}})).status).toBe(400);
    expect((await patch({retention: {backupDays: 3}})).status).toBe(400);

    const ok = await patch({
      general: {orgName: 'Acme Recovery', supportEmail: 'Help@Acme.test', timezone: 'Africa/Lagos', language: 'fr'},
      access: {mfaRequirement: 'admins'},
      notifications: {weeklyReports: true},
      retention: {backupDays: 90},
    });
    expect(ok.status).toBe(200);
    const res = await call('get', 'settings-overview', 'ADMIN', 'admin');
    expect(res.body.system).toEqual({
      general: {orgName: 'Acme Recovery', supportEmail: 'help@acme.test', timezone: 'Africa/Lagos', language: 'fr'},
      access: {mfaRequirement: 'admins'},
      notifications: {systemUpdates: true, securityAlerts: true, weeklyReports: true},
      retention: {backupDays: 90},
    });
    const entry = res.body.changes.find(item => item.action === 'System settings changed');
    expect(entry.detail.changes).toEqual(
      expect.arrayContaining([
        {setting: 'general.orgName', from: 'iSaveCloud', to: 'Acme Recovery'},
        {setting: 'retention.backupDays', from: 30, to: 90},
        {setting: 'notifications.weeklyReports', from: false, to: true},
      ]),
    );
    // A partial change keeps everything else.
    expect((await patch({notifications: {securityAlerts: false}})).status).toBe(200);
    const after = await call('get', 'settings-overview', 'ADMIN', 'admin');
    expect(after.body.system.general.orgName).toBe('Acme Recovery');
    expect(after.body.system.notifications).toEqual({systemUpdates: true, securityAlerts: false, weeklyReports: true});
  });
});

describe('customer queue', () => {
  const ids = {};
  beforeAll(async () => {
    const insert = (id, priority, status, ageHours, extra = '') =>
      db.query(
        `INSERT INTO support_tickets(id,user_id,subject,message,priority,status,category,created_at,updated_at${extra ? ',assignee_id' : ''}) VALUES($1,'customer',$2,'Details',$3,$4,'Account Access',NOW()-make_interval(hours => $5::int),NOW()-make_interval(hours => $5::int)${extra ? ",'staff'" : ''})`,
        [id, `Queue ${id}`, priority, status, ageHours],
      );
    await insert('q-breach', 'high', 'OPEN', 6);
    await insert('q-fresh', 'low', 'OPEN', 1);
    await insert('q-mine', 'medium', 'IN_PROGRESS', 2, 'x');
    await insert('q-wait', 'high', 'WAITING', 30);
    ids.ok = true;
  });

  test('is for staff only', async () => {
    expect((await call('get', 'queue', 'USER', 'customer')).status).toBe(403);
    expect((await call('get', 'queue', 'STAFF', 'staff')).status).toBe(200);
  });

  test('orders by SLA urgency, derives SLA state and masks customers', async () => {
    const res = await call('get', 'queue?pageSize=50', 'STAFF', 'staff');
    const list = res.body.tickets.filter(ticket => ticket.id.startsWith('q-'));
    expect(list[0].id).toBe('q-breach');
    expect(list[0].sla).toMatchObject({breached: true, atRisk: true, targetHours: 4});
    expect(list.find(ticket => ticket.id === 'q-fresh').sla.atRisk).toBe(false);
    const waiting = list.find(ticket => ticket.id === 'q-wait');
    expect(waiting).toMatchObject({status: 'Waiting'});
    expect(waiting.sla).toMatchObject({paused: true, remainingHours: null, breached: false});
    expect(list[0].customer).toContain('***');
    expect(res.body.kpis.slaBreached).toBeGreaterThanOrEqual(1);
    expect(res.body.counts.waiting).toBeGreaterThanOrEqual(1);
  });

  test('filters by tab, priority and search, and paginates', async () => {
    const mine = await call('get', 'queue?tab=mine', 'STAFF', 'staff');
    expect(mine.body.tickets.every(ticket => ticket.assigneeId === 'staff')).toBe(true);
    expect(mine.body.tickets.some(ticket => ticket.id === 'q-mine')).toBe(true);
    const waiting = await call('get', 'queue?tab=waiting', 'STAFF', 'staff');
    expect(waiting.body.tickets.map(ticket => ticket.id)).toContain('q-wait');
    const high = await call('get', 'queue?priority=High&q=q-breach', 'STAFF', 'staff');
    expect(high.body.tickets.map(ticket => ticket.id)).toEqual(['q-breach']);
    const paged = await call('get', 'queue?pageSize=5&page=1', 'STAFF', 'staff');
    expect(paged.body.tickets.length).toBeLessThanOrEqual(5);
    expect(paged.body.pages).toBeGreaterThanOrEqual(1);
    const clamped = await call('get', 'queue?page=999', 'STAFF', 'staff');
    expect(clamped.body.page).toBe(clamped.body.pages);
  });

  test('detail masks the customer and customer lookup never returns full emails', async () => {
    const detail = await call('get', 'queue/q-breach', 'STAFF', 'staff');
    expect(detail.status).toBe(200);
    expect(detail.body.customer.email).toContain('***');
    expect(JSON.stringify(detail.body)).not.toMatch(/@[a-z]+\.[a-z]+"[^}]*"reference":"[a-z0-9-]{20,}/);
    expect((await call('get', 'queue/missing', 'STAFF', 'staff')).status).toBe(404);
    expect((await call('get', 'queue/customers?q=ab', 'STAFF', 'staff')).body.customers).toEqual([]);
    const found = await call('get', 'queue/customers?q=customer', 'STAFF', 'staff');
    expect(found.status).toBe(200);
    found.body.customers.forEach(customer => expect(customer.email).toContain('***'));
  });

  test('waiting is a valid status and a cleaned-up queue leaves no test data', async () => {
    expect((await call('patch', 'tickets/q-fresh', 'STAFF', 'staff').send({action: 'status', status: 'WAITING'})).status).toBe(200);
    const res = await call('get', 'queue?q=q-fresh', 'STAFF', 'staff');
    expect(res.body.tickets[0].status).toBe('Waiting');
    await db.query(`DELETE FROM support_tickets WHERE id LIKE 'q-%'`);
  });
});

describe('user lookup', () => {
  let grant;
  // Identity-verification grants are only issued for ordinary customer accounts (v8.2). An earlier test in this file
  // promotes the shared `customer` fixture (invitation acceptance), so restore its customer role before this block.
  beforeAll(async () => {
    await db.query(`UPDATE users SET role='USER' WHERE id='customer'`);
  });
  test('is staff only and needs at least three characters', async () => {
    expect((await call('get', 'lookup?q=customer', 'USER', 'customer')).status).toBe(403);
    expect((await call('get', 'lookup?q=cu', 'STAFF', 'staff')).body.matches).toEqual([]);
  });

  test('search returns only masked matches by email, id or ticket number', async () => {
    const byEmail = await call('get', 'lookup?q=private@', 'STAFF', 'staff');
    expect(byEmail.body.matches).toHaveLength(1);
    expect(byEmail.body.matches[0]).toMatchObject({id: 'customer', name: 'C.'});
    expect(JSON.stringify(byEmail.body)).not.toContain('private@example.invalid');
    expect((await call('get', 'lookup?q=customer', 'STAFF', 'staff')).body.matches[0].id).toBe('customer');
    const ticket = await call('post', 'tickets', 'STAFF', 'staff').send({userId: 'customer', subject: 'Lookup case', message: 'Details', category: 'Account Access', priority: 'LOW'});
    const byTicket = await call('get', `lookup?q=ISC-${1000 + ticket.body.no}`, 'STAFF', 'staff');
    expect(byTicket.body.matches.map(match => match.id)).toEqual(['customer']);
  });

  test('details are refused until identity is verified, and the verification is audited', async () => {
    expect((await call('get', 'lookup/customer', 'STAFF', 'staff')).status).toBe(403);
    expect((await call('get', 'lookup/customer?grant=nope', 'STAFF', 'staff')).body.verificationRequired).toBe(true);
    const verify = body => call('post', 'lookup/verify', 'STAFF', 'staff').send({userId: 'customer', method: 'email_code', confirmed: true, ...body});
    expect((await verify({method: 'guess'})).status).toBe(400);
    expect((await verify({confirmed: false})).status).toBe(400);
    expect((await verify({userId: 'nobody'})).status).toBe(404);
    const ok = await verify({reference: 'ISC-1001'});
    expect(ok.status).toBe(201);
    grant = ok.body.grant;
    const audit = await db.query(`SELECT detail FROM operations_audit WHERE action='Customer identity verified' ORDER BY created_at DESC LIMIT 1`);
    expect(audit.rows[0].detail.reference).toBe('ISC-1001');
  });

  test('a verified lookup returns masked support details and cannot be reused by someone else', async () => {
    const res = await call('get', `lookup/customer?grant=${grant}`, 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.account).toMatchObject({id: 'customer', name: 'C.', status: 'Active'});
    expect(res.body.account.email).toContain('***');
    expect(JSON.stringify(res.body)).not.toContain('private@example.invalid');
    expect(res.body.storage.quotaBytes).toBeGreaterThan(0);
    expect(res.body.cases.length).toBeGreaterThan(0);
    expect((await call('get', `lookup/customer?grant=${grant}`, 'ADMIN', 'admin')).status).toBe(403);
    expect((await call('get', `lookup/staff?grant=${grant}`, 'STAFF', 'staff')).status).toBe(403);
    const viewed = await db.query(`SELECT 1 FROM operations_audit WHERE action='Account details viewed' AND target='customer'`);
    expect(viewed.rows.length).toBeGreaterThan(0);
  });

  test('an expired verification no longer works', async () => {
    await db.query(`UPDATE operations_lookup_grants SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1`, [grant]);
    expect((await call('get', `lookup/customer?grant=${grant}`, 'STAFF', 'staff')).status).toBe(403);
    await db.query(`DELETE FROM support_tickets WHERE subject='Lookup case'`);
  });
});

describe('storage assistance', () => {
  let grant;
  let requestId;
  beforeAll(async () => {
    await db.query(`UPDATE users SET role='USER' WHERE id='customer'`);
    await db.query(`UPDATE operations_records SET status='REJECTED' WHERE kind='review' AND status='PENDING' AND payload->>'userId'='customer'`);
    await db.query(
      `INSERT INTO support_tickets(id,user_id,subject,message,priority,status,category) VALUES('st-1','customer','Near quota - needs guidance','Out of space','high','open','Storage & Billing'),('st-2','customer','Sync stuck at 99%','Sync','low','open','Sync & Desktop App')`,
    );
    const verify = await call('post', 'lookup/verify', 'STAFF', 'staff').send({userId: 'customer', method: 'in_app', confirmed: true});
    grant = verify.body.grant;
  });
  afterAll(async () => {
    await db.query(`DELETE FROM support_tickets WHERE id LIKE 'st-%'`);
  });

  test('overview lists storage cases and KPIs for staff only', async () => {
    expect((await call('get', 'storage-assist', 'USER', 'customer')).status).toBe(403);
    const res = await call('get', 'storage-assist', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.cases.map(item => item.id)).toEqual(expect.arrayContaining(['st-1', 'st-2']));
    expect(res.body.cases.find(item => item.id === 'st-1').customer).toContain('••');
    expect(res.body.kpis.storageCases).toBeGreaterThanOrEqual(2);
    expect(res.body.kpis.syncIssues).toBeGreaterThanOrEqual(1);
    expect(res.body.options.limitsGb).toContain(100);
  });

  test('usage detail needs identity verification and returns a 30 day trend', async () => {
    expect((await call('get', 'storage-assist/customer', 'STAFF', 'staff')).status).toBe(403);
    const res = await call('get', `storage-assist/customer?grant=${grant}`, 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.trend).toHaveLength(30);
    expect(res.body.usage.quotaBytes).toBeGreaterThan(0);
    expect(res.body.account.email).toContain('***');
  });

  test('quota requests need confirmation, verification, a higher limit and a second administrator', async () => {
    const send = body => call('post', 'quota-requests', 'STAFF', 'staff').send({userId: 'customer', grant, quotaGb: 100, reason: 'Near or at quota', customerConfirmed: true, ...body});
    expect((await send({customerConfirmed: false})).status).toBe(400);
    expect((await send({quotaGb: 7})).status).toBe(400);
    expect((await send({reason: 'because'})).status).toBe(400);
    expect((await send({grant: 'nope'})).status).toBe(403);
    await db.query(`UPDATE users SET storage_limit_gb=50 WHERE id='customer'`);
    expect((await send({quotaGb: 20})).status).toBe(400);
    const ok = await send({details: 'Customer backs up two laptops'});
    expect(ok.status).toBe(201);
    requestId = ok.body.id;
    expect((await send({})).status).toBe(409);
    const overview = await call('get', 'storage-assist', 'STAFF', 'staff');
    expect(overview.body.kpis.awaiting).toBeGreaterThanOrEqual(1);
    expect(overview.body.cases.find(item => item.id === 'st-1').status).toBe('Awaiting Approval');
    // staff cannot approve, and the requester cannot approve their own request
    expect((await call('post', `records/${requestId}/decision`, 'STAFF', 'staff').send({decision: 'APPROVED'})).status).toBe(403);
    const approved = await call('post', `records/${requestId}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'});
    expect(approved.status).toBe(200);
    const row = await db.query(`SELECT storage_limit_gb FROM users WHERE id='customer'`);
    expect(Number(row.rows[0].storage_limit_gb)).toBe(100);
    await db.query(`UPDATE users SET storage_limit_gb=NULL WHERE id='customer'`);
  });
});

describe('incident monitor', () => {
  let incident;
  test('is staff only and starts operational', async () => {
    expect((await call('get', 'incident-overview', 'USER', 'customer')).status).toBe(403);
    const res = await call('get', 'incident-overview', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.banner).toBe('operational');
    expect(res.body.services.map(service => service.name)).toEqual(['API', 'Uploads', 'Sync', 'Sharing', 'Billing']);
    expect(res.body.services.every(service => service.status === 'Operational' && service.uptime === 100)).toBe(true);
  });

  test('declaring validates input and degrades only the affected service', async () => {
    const declare = body => call('post', 'incidents', 'STAFF', 'staff').send({title: 'Sync delays', severity: 'Major', service: 'Sync', region: 'US East', affectedCustomers: 126, ...body});
    expect((await declare({title: ''})).status).toBe(400);
    expect((await declare({severity: 'Huge'})).status).toBe(400);
    expect((await declare({service: 'Email'})).status).toBe(400);
    expect((await declare({region: 'Mars'})).status).toBe(400);
    expect((await declare({affectedCustomers: -1})).status).toBe(400);
    expect((await declare({ownerId: 'customer'})).status).toBe(400);
    const ok = await declare({escalationChannel: '#inc-sync', note: 'Customers report slow sync'});
    expect(ok.status).toBe(201);
    expect(ok.body.code).toMatch(/^INC-\d{4}-\d{4}-\d{3}$/);
    incident = ok.body.id;
    const res = await call('get', 'incident-overview', 'STAFF', 'staff');
    expect(res.body).toMatchObject({banner: 'degraded', ongoing: 1});
    expect(res.body.kpis).toMatchObject({active: 1, major: 1, customersImpacted: 126, degraded: 1, updatesPending: 1});
    expect(res.body.services.find(service => service.name === 'Sync')).toMatchObject({status: 'Degraded'});
    expect(res.body.services.find(service => service.name === 'Uploads').status).toBe('Operational');
    expect(res.body.regions).toEqual([{name: 'US East', customers: 126}]);
    expect(res.body.timeline.at(-1)).toMatchObject({incidents: 1, customers: 126});
    expect(res.body.incidents[0]).toMatchObject({owner: 'Staff', customerUpdate: 'NOT_STARTED', status: 'INVESTIGATING'});
  });

  test('updates, customer updates and resolution are recorded', async () => {
    const patch = body => call('patch', `incidents/${incident}`, 'STAFF', 'staff').send(body);
    expect((await patch({action: 'nope'})).status).toBe(400);
    expect((await patch({action: 'update', status: 'FIXED', note: 'x'})).status).toBe(400);
    expect((await patch({action: 'update', customerFacing: true})).status).toBe(400);
    expect((await patch({action: 'update', status: 'IDENTIFIED', note: 'Root cause found', customerFacing: true})).status).toBe(200);
    let res = await call('get', 'incident-overview', 'STAFF', 'staff');
    expect(res.body.incidents[0]).toMatchObject({status: 'IDENTIFIED', customerUpdate: 'IN_PROGRESS'});
    expect((await patch({action: 'complete_customer_update'})).status).toBe(400);
    expect((await patch({action: 'complete_customer_update', note: 'Fix deployed, sync is recovering'})).status).toBe(200);
    expect((await patch({action: 'resolve', note: 'Resolved'})).status).toBe(200);
    expect((await patch({action: 'resolve', note: 'again'})).status).toBe(409);
    res = await call('get', 'incident-overview', 'STAFF', 'staff');
    expect(res.body.banner).toBe('operational');
    expect(res.body.kpis.active).toBe(0);
    expect(res.body.incidents[0]).toMatchObject({status: 'RESOLVED', customerUpdate: 'COMPLETED'});
    expect(res.body.services.find(service => service.name === 'Sync').uptime).toBeLessThanOrEqual(100);
    const detail = await call('get', `incidents/${incident}`, 'STAFF', 'staff');
    expect(detail.body.updates.map(update => update.body)).toEqual(expect.arrayContaining(['Root cause found', 'Resolved']));
    expect((await call('get', 'incidents/missing', 'STAFF', 'staff')).status).toBe(404);
    const audit = await db.query(`SELECT action FROM operations_audit WHERE action LIKE 'Incident%'`);
    expect(audit.rows.length).toBeGreaterThanOrEqual(4);
  });

  test('a critical incident reports an outage', async () => {
    const res = await call('post', 'incidents', 'STAFF', 'staff').send({title: 'Uploads down', severity: 'Critical', service: 'Uploads'});
    const overview = await call('get', 'incident-overview', 'STAFF', 'staff');
    expect(overview.body.banner).toBe('outage');
    expect(overview.body.services.find(service => service.name === 'Uploads').status).toBe('Outage');
    await call('patch', `incidents/${res.body.id}`, 'STAFF', 'staff').send({action: 'resolve', note: 'Back'});
  });
});

describe('sharing and recovery', () => {
  let grant;
  beforeAll(async () => {
    await db.query(`UPDATE users SET role='USER' WHERE id='customer'`);
    await db.query(
      `INSERT INTO "SecureFile"(id,"userId",name,folder,"mimeType","sizeBytes","ownerName",status,scanned,"updatedAt") VALUES
        ('sf-del','customer','Holiday_Photos.zip','Photos','application/zip',1000,'Customer','DELETED',true,NOW()-INTERVAL '2 days'),
        ('sf-old','customer','Old_Archive.zip','Photos','application/zip',1000,'Customer','DELETED',true,NOW()-INTERVAL '120 days'),
        ('sf-act','customer','Plan_Draft.pdf','Docs','application/pdf',1000,'Customer','ACTIVE',false,NOW())`,
    );
    await db.query(
      `INSERT INTO "SecureShare"(id,"resourceName","recipientEmail","accessPolicy",status,"expiresAt","downloadAllowed","createdById") VALUES
        ('sh-act','Plan_Draft.pdf','','View only','ACTIVE',NULL,true,'customer'),
        ('sh-perm','Plan_Draft.pdf','a@b.co','View only','ACTIVE',NOW()+INTERVAL '90 days',true,'customer')`,
    );
    grant = (await call('post', 'lookup/verify', 'STAFF', 'staff').send({userId: 'customer', method: 'in_app', confirmed: true})).body.grant;
  });
  afterAll(async () => {
    await db.query(`DELETE FROM "SecureFile" WHERE id LIKE 'sf-%'`);
    await db.query(`DELETE FROM "SecureShare" WHERE id LIKE 'sh-%'`);
  });

  test('overview masks names and customers and derives eligibility', async () => {
    expect((await call('get', 'sharing-assist', 'USER', 'customer')).status).toBe(403);
    const res = await call('get', 'sharing-assist', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    const open = res.body.shares.find(item => item.id === 'sh-act');
    expect(open).toMatchObject({scope: 'Anyone (link)', scan: 'Not scanned', review: true, linkStatus: 'Active'});
    expect(open.file).toMatch(/^Pl•+\.pdf$/);
    expect(open.customer).toContain('***');
    expect(open.eligible).toMatchObject({revoke: true, permissions: true});
    expect(res.body.shares.find(item => item.id === 'sh-perm').review).toBe(false);
    expect(res.body.deleted.find(item => item.id === 'sf-del').eligible.restore).toBe(true);
    expect(res.body.deleted.find(item => item.id === 'sf-old').eligible.restore).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('Holiday_Photos');
    expect(res.body.kpis.securityReview).toBeGreaterThanOrEqual(1);
  });

  test('requests need consent, verification, eligibility and are reviewed by an administrator', async () => {
    const send = body => call('post', 'sharing-actions', 'STAFF', 'staff').send({action: 'restore_file', targetId: 'sf-del', grant, consent: true, reason: 'Customer deleted by mistake', ...body});
    expect((await send({action: 'wipe'})).status).toBe(400);
    expect((await send({consent: false})).status).toBe(400);
    expect((await send({reason: ''})).status).toBe(400);
    expect((await send({grant: 'nope'})).status).toBe(403);
    expect((await send({targetId: 'missing'})).status).toBe(404);
    expect((await send({targetId: 'sf-old'})).status).toBe(409);
    expect((await send({action: 'change_permissions', targetId: 'sh-act'})).status).toBe(400);
    const ok = await send({});
    expect(ok.status).toBe(201);
    expect((await send({})).status).toBe(409);
    let res = await call('get', 'sharing-assist', 'STAFF', 'staff');
    expect(res.body.kpis.recovery).toBe(1);
    expect(res.body.activity[0]).toMatchObject({status: 'In Review', action: 'Restore file requested'});
    expect((await call('post', `records/${ok.body.id}/decision`, 'STAFF', 'staff').send({decision: 'APPROVED'})).status).toBe(403);
    expect((await call('post', `records/${ok.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(200);
    expect((await db.query(`SELECT status FROM "SecureFile" WHERE id='sf-del'`)).rows[0].status).toBe('ACTIVE');
    res = await call('get', 'sharing-assist', 'STAFF', 'staff');
    expect(res.body.activity[0]).toMatchObject({status: 'Completed', action: 'File restored'});
  });

  test('approved revoke and permission changes are applied to the link', async () => {
    const send = body => call('post', 'sharing-actions', 'STAFF', 'staff').send({grant, consent: true, reason: 'Customer asked', ...body});
    const perm = await send({action: 'change_permissions', targetId: 'sh-perm', options: {expiresInDays: 7, disableDownload: true}});
    expect(perm.status).toBe(201);
    await call('post', `records/${perm.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'});
    const row = (await db.query(`SELECT "downloadAllowed","expiresAt" FROM "SecureShare" WHERE id='sh-perm'`)).rows[0];
    expect(row.downloadAllowed).toBe(false);
    expect(new Date(row.expiresAt).getTime()).toBeLessThan(Date.now() + 8 * 86400000);
    const revoke = await send({action: 'revoke_link', targetId: 'sh-act'});
    expect(revoke.status).toBe(201);
    expect((await call('post', `records/${revoke.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'REJECTED'})).status).toBe(200);
    expect((await db.query(`SELECT status FROM "SecureShare" WHERE id='sh-act'`)).rows[0].status).toBe('ACTIVE');
    const again = await send({action: 'revoke_link', targetId: 'sh-act'});
    await call('post', `records/${again.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'});
    expect((await db.query(`SELECT status FROM "SecureShare" WHERE id='sh-act'`)).rows[0].status).toBe('REVOKED');
    expect((await send({action: 'revoke_link', targetId: 'sh-act'})).status).toBe(409);
  });
});

describe('customer communications', () => {
  let id;
  const make = body => call('post', 'messages', 'STAFF', 'staff').send({subject: 'Service Update', body: 'All good now.', channel: 'Email', audience: 'all', ...body});
  test('staff only; validates input', async () => {
    expect((await call('get', 'comms-overview', 'USER', 'customer')).status).toBe(403);
    expect((await make({subject: ''})).status).toBe(400);
    expect((await make({channel: 'SMS'})).status).toBe(400);
    expect((await make({audience: 'everyone'})).status).toBe(400);
    expect((await make({channel: 'Status Page'})).status).toBe(400);
    expect((await make({scheduledAt: '2001-01-01T00:00:00Z'})).status).toBe(400);
  });
  test('draft, submit, then another reviewer approves; staff cannot approve', async () => {
    const draft = await make({});
    expect(draft.body.status).toBe('DRAFT');
    id = draft.body.id;
    let res = await call('get', 'comms-overview', 'STAFF', 'staff');
    expect(res.body.kpis.drafts).toBe(1);
    expect(res.body.templates.length).toBeGreaterThanOrEqual(4);
    expect(res.body.queue[0].recipients).toBeGreaterThan(0);
    expect((await call('patch', `messages/${id}`, 'STAFF', 'staff').send({action: 'approve'})).status).toBe(403);
    expect((await call('patch', `messages/${id}`, 'STAFF', 'staff').send({action: 'submit'})).status).toBe(200);
    expect((await call('patch', `messages/${id}`, 'STAFF', 'staff').send({action: 'submit'})).status).toBe(409);
    expect((await call('patch', `messages/${id}`, 'STAFF', 'staff').send({action: 'approve'})).status).toBe(403);
    expect((await call('patch', `messages/${id}`, 'ADMIN', 'admin').send({action: 'approve'})).status).toBe(200);
    res = await call('get', 'comms-overview', 'STAFF', 'staff');
    expect(res.body.queue[0]).toMatchObject({status: 'APPROVED', delivery: 'NOT_SENT'});
    expect((await call('patch', `messages/${id}`, 'ADMIN', 'admin').send({action: 'reject'})).status).toBe(409);
  });
  test('admin cannot approve their own message; scheduled approval is queued', async () => {
    const own = await call('post', 'messages', 'ADMIN', 'admin').send({subject: 'Own', body: 'x', channel: 'In-App', audience: 'paid', submit: true});
    expect((await call('patch', `messages/${own.body.id}`, 'ADMIN', 'admin').send({action: 'approve'})).status).toBe(403);
    const future = new Date(Date.now() + 86400000).toISOString();
    const sched = await make({submit: true, scheduledAt: future});
    await call('patch', `messages/${sched.body.id}`, 'ADMIN', 'admin').send({action: 'approve'});
    const res = await call('get', 'comms-overview', 'STAFF', 'staff');
    expect(res.body.kpis.scheduled).toBe(1);
    await db.query(`DELETE FROM operations_messages`);
  });
});

describe('knowledge base', () => {
  test('lists approved articles with categories, popular and recent', async () => {
    const res = await call('get', 'kb', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.articles.length).toBeGreaterThanOrEqual(8);
    expect(res.body.categories.find(item => item.name === 'Storage & Sync').count).toBeGreaterThanOrEqual(2);
    expect(res.body.popular).toHaveLength(5);
    expect(res.body.articles[0].helpful).toBeNull();
    expect((await call('get', 'kb', 'USER', 'customer')).status).toBe(403);
  });
  test('reading counts views; feedback is one vote per person', async () => {
    const a = await call('get', 'kb/kb-sync-paused', 'STAFF', 'staff');
    expect(a.body.body).toContain('1.');
    expect((await call('post', 'kb/kb-sync-paused/feedback', 'STAFF', 'staff').send({helpful: 'yes'})).status).toBe(400);
    await call('post', 'kb/kb-sync-paused/feedback', 'STAFF', 'staff').send({helpful: true});
    await call('post', 'kb/kb-sync-paused/feedback', 'STAFF', 'staff').send({helpful: false});
    await call('post', 'kb/kb-sync-paused/feedback', 'ADMIN', 'admin').send({helpful: true});
    const b = await call('get', 'kb/kb-sync-paused', 'STAFF', 'staff');
    expect(b.body).toMatchObject({helpful: 50, votes: 2, myVote: false});
    expect((await call('get', 'kb/missing', 'STAFF', 'staff')).status).toBe(404);
  });
  test('suggestions need an editor to publish and cannot be self-approved', async () => {
    const send = body => call('post', 'kb-suggestions', 'STAFF', 'staff').send({title: 'New guide', category: 'Account Access', body: 'Step one. Step two.', ...body});
    expect((await send({title: ''})).status).toBe(400);
    expect((await send({category: 'Other'})).status).toBe(400);
    expect((await send({articleId: 'nope'})).status).toBe(404);
    const create = await send({});
    const edit = await send({articleId: 'kb-two-factor', title: 'Manage two-step authentication v2'});
    expect(create.status).toBe(201);
    let kb = await call('get', 'kb', 'ADMIN', 'admin');
    expect(kb.body.pending).toHaveLength(2);
    expect((await call('get', 'kb', 'STAFF', 'staff')).body.pending).toEqual([]);
    expect((await call('post', `kb-suggestions/${create.body.id}/decision`, 'STAFF', 'staff').send({decision: 'APPROVED'})).status).toBe(403);
    expect((await call('post', `kb-suggestions/${create.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(200);
    expect((await call('post', `kb-suggestions/${edit.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(200);
    expect((await call('post', `kb-suggestions/${edit.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(409);
    kb = await call('get', 'kb', 'STAFF', 'staff');
    expect(kb.body.articles.some(item => item.title === 'New guide')).toBe(true);
    expect(kb.body.articles.some(item => item.title === 'Manage two-step authentication v2')).toBe(true);
    const own = await call('post', 'kb-suggestions', 'ADMIN', 'admin').send({title: 'Mine', category: 'Account Access', body: 'x'});
    expect((await call('post', `kb-suggestions/${own.body.id}/decision`, 'ADMIN', 'admin').send({decision: 'APPROVED'})).status).toBe(403);
    await db.query(`DELETE FROM operations_kb_suggestions`);
    await db.query(`DELETE FROM operations_kb_articles WHERE title='New guide'`);
  });
});

describe('reports', () => {
  beforeAll(async () => {
    await db.query(`UPDATE users SET role='USER' WHERE id='customer'`);
    await db.query(
      `INSERT INTO support_tickets(id,user_id,subject,message,priority,status,category,created_at,updated_at,resolved_at,assignee_id) VALUES
       ('rp-1','customer','A','m','high','RESOLVED','Data Recovery',NOW()-INTERVAL '3 days',NOW(),NOW()-INTERVAL '3 days'+INTERVAL '2 hours','staff'),
       ('rp-2','customer','B','m','high','RESOLVED','Data Recovery',NOW()-INTERVAL '2 days',NOW(),NOW()-INTERVAL '2 days'+INTERVAL '9 hours','staff'),
       ('rp-3','customer','C','m','low','OPEN','Account Access',NOW()-INTERVAL '1 day',NOW(),NULL,NULL)`,
    );
  });
  afterAll(async () => db.query(`DELETE FROM support_tickets WHERE id LIKE 'rp-%'`));
  test('aggregates cases without exposing customers', async () => {
    expect((await call('get', 'reports', 'USER', 'customer')).status).toBe(403);
    const res = await call('get', 'reports', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.current.resolved).toBeGreaterThanOrEqual(2);
    expect(res.body.current.slaMet).toBeLessThan(100);
    const rec = res.body.categories.find(item => item.name === 'Data Recovery');
    expect(rec).toMatchObject({cases: 2});
    expect(rec.slaMet).toBe(50);
    expect(res.body.team.find(item => item.name === 'Staff').resolved).toBe(2);
    expect(res.body.series.length).toBe(30);
    expect(JSON.stringify(res.body)).not.toContain('example.invalid');
  });
  test('validates and filters', async () => {
    expect((await call('get', 'reports?from=2020-01-01&to=2021-01-01', 'STAFF', 'staff')).status).toBe(400);
    expect((await call('get', 'reports?from=2026-02-01&to=2026-01-01', 'STAFF', 'staff')).status).toBe(400);
    const low = await call('get', 'reports?priority=Low', 'STAFF', 'staff');
    expect(low.body.categories.map(item => item.name)).toEqual(['Account Access']);
  });
});

describe('shift handoff', () => {
  let id;
  test('overview ranks live work and starts without a handoff', async () => {
    expect((await call('get', 'handoff-overview', 'USER', 'customer')).status).toBe(403);
    const res = await call('get', 'handoff-overview', 'STAFF', 'staff');
    expect(res.status).toBe(200);
    expect(res.body.current).toBeNull();
    expect(res.body.staff.length).toBeGreaterThan(1);
  });
  test('create, checklist by outgoing owner, acknowledge by incoming only', async () => {
    const make = body => call('post', 'handoffs', 'STAFF', 'staff').send({toId: 'reviewer', summary: 'Quiet shift', ...body});
    expect((await make({toId: 'staff'})).status).toBe(400);
    expect((await make({toId: 'customer'})).status).toBe(400);
    const ok = await make({});
    expect(ok.status).toBe(201);
    id = ok.body.id;
    expect((await make({})).status).toBe(409);
    expect((await call('patch', `handoffs/${id}`, 'ADMIN', 'reviewer').send({action: 'acknowledge'})).status).toBe(409);
    expect((await call('patch', `handoffs/${id}`, 'ADMIN', 'reviewer').send({action: 'check', item: 'cases', done: true})).status).toBe(403);
    for (const item of ['cases', 'callbacks', 'incidents']) await call('patch', `handoffs/${id}`, 'STAFF', 'staff').send({action: 'check', item, done: true});
    expect((await call('patch', `handoffs/${id}`, 'STAFF', 'staff').send({action: 'check', item: 'bogus', done: true})).status).toBe(400);
    expect((await call('patch', `handoffs/${id}`, 'ADMIN', 'reviewer').send({action: 'acknowledge'})).status).toBe(409);
    await call('patch', `handoffs/${id}`, 'STAFF', 'staff').send({action: 'check', item: 'approvals', done: true});
    expect((await call('patch', `handoffs/${id}`, 'STAFF', 'staff').send({action: 'acknowledge'})).status).toBe(403);
    expect((await call('patch', `handoffs/${id}`, 'ADMIN', 'reviewer').send({action: 'acknowledge'})).status).toBe(200);
    const res = await call('get', 'handoff-overview', 'STAFF', 'staff');
    expect(res.body.current).toBeNull();
    expect(res.body.history[0]).toMatchObject({status: 'ACKNOWLEDGED', toName: 'Reviewer'});
    expect((await call('patch', `handoffs/${id}`, 'ADMIN', 'reviewer').send({action: 'acknowledge'})).status).toBe(409);
  });
  test('shift notes', async () => {
    expect((await call('post', 'handoff-notes', 'STAFF', 'staff').send({body: ''})).status).toBe(400);
    expect((await call('post', 'handoff-notes', 'STAFF', 'staff').send({body: 'Watch uploads'})).status).toBe(201);
    const res = await call('get', 'handoff-overview', 'STAFF', 'staff');
    expect(res.body.notes[0].body).toBe('Watch uploads');
    expect(res.body.kpis.notes).toBe(1);
    await db.query(`DELETE FROM operations_handoff_notes`);
    await db.query(`DELETE FROM operations_handoffs`);
  });
});

describe('staff availability', () => {
  test('defaults to available, can be changed, and rejects other values', async () => {
    expect((await call('get', 'staff-me', 'USER', 'customer')).status).toBe(403);
    expect((await call('get', 'staff-me', 'STAFF', 'staff')).body).toMatchObject({status: 'AVAILABLE', role: 'Staff Member'});
    expect((await call('put', 'staff-me', 'STAFF', 'staff').send({status: 'GONE'})).status).toBe(400);
    expect((await call('put', 'staff-me', 'STAFF', 'staff').send({status: 'busy'})).status).toBe(200);
    expect((await call('get', 'staff-me', 'STAFF', 'staff')).body.status).toBe('BUSY');
    expect((await call('get', 'staff-me', 'ADMIN', 'admin')).body.status).toBe('AVAILABLE');
  });
});

describe('global user map', () => {
  beforeAll(async () => {
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(); ALTER TABLE users ADD COLUMN IF NOT EXISTS registration_profile JSONB`);
    await db.query(
      `INSERT INTO users(id,email,full_name,role,plan_id,registration_profile,email_verified,created_at) VALUES
       ('g1','g1@example.invalid','G One','USER','free','{"country":"Nigeria"}',true,NOW()-INTERVAL '5 days'),
       ('g2','g2@example.invalid','G Two','USER','pro','{"country":"nigeria"}',false,NOW()-INTERVAL '4 days'),
       ('g3','g3@example.invalid','G Three','USER','free','{"country":"United States"}',true,NOW()-INTERVAL '3 days'),
       ('g4','g4@example.invalid','G Four','USER','free','{"country":"Atlantis"}',true,NOW()-INTERVAL '2 days')`,
    );
  });
  afterAll(async () => {
    await db.query(`DELETE FROM users WHERE id LIKE 'g_'`);
    await db.query(`DELETE FROM operations_region_coverage`);
  });
  test('admin only and returns aggregates with no personal data', async () => {
    expect((await call('get', 'geo-map', 'STAFF', 'staff')).status).toBe(403);
    const res = await call('get', 'geo-map', 'ADMIN', 'admin');
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('example.invalid');
    expect(body).not.toContain('"g1"');
    const ng = res.body.countries.find(item => item.code === 'NG');
    expect(ng).toMatchObject({users: 2, region: 'WEST_AFRICA', verifiedRate: 50});
    expect(res.body.countries.find(item => item.code === 'US').users).toBe(1);
    expect(res.body.summary.unrecognized).toBeGreaterThanOrEqual(1);
    expect(res.body.regions.find(item => item.code === 'OTHER').users).toBeGreaterThanOrEqual(1);
    expect(res.body.insights.some(item => item.type === 'data')).toBe(true);
    expect(res.body.trend.reduce((sum, item) => sum + item.registrations, 0)).toBeGreaterThanOrEqual(4);
  });
  test('filters by plan, status and metric, and validates dates', async () => {
    const paid = await call('get', 'geo-map?plan=pro', 'ADMIN', 'admin');
    expect(paid.body.countries.map(item => item.code)).toEqual(['NG']);
    expect(paid.body.summary.users).toBe(1);
    const verified = await call('get', 'geo-map?metric=verified', 'ADMIN', 'admin');
    expect(verified.body.countries.find(item => item.code === 'NG').value).toBe(1);
    expect((await call('get', 'geo-map?from=2026-02-01&to=2026-01-01', 'ADMIN', 'admin')).status).toBe(400);
    expect((await call('get', 'geo-map?from=2001-01-01&to=2026-01-01', 'ADMIN', 'admin')).status).toBe(400);
  });
  test('support coverage is recorded, audited and changes the recommendation', async () => {
    const before = await call('get', 'geo-map', 'ADMIN', 'admin');
    expect(before.body.insights.some(item => item.type === 'coverage')).toBe(true);
    expect((await call('put', 'geo-coverage/OTHER', 'ADMIN', 'admin').send({staffed: true, hoursWeekly: 40})).status).toBe(400);
    expect((await call('put', 'geo-coverage/WEST_AFRICA', 'ADMIN', 'admin').send({staffed: true, hoursWeekly: 0})).status).toBe(400);
    expect((await call('put', 'geo-coverage/WEST_AFRICA', 'STAFF', 'staff').send({staffed: true, hoursWeekly: 40})).status).toBe(403);
    expect((await call('put', 'geo-coverage/WEST_AFRICA', 'ADMIN', 'admin').send({staffed: true, hoursWeekly: 40})).status).toBe(200);
    const after = await call('get', 'geo-map', 'ADMIN', 'admin');
    expect(after.body.regions.find(item => item.code === 'WEST_AFRICA').coverage).toMatchObject({staffed: true, hoursWeekly: 40});
    const audit = await db.query(`SELECT 1 FROM operations_audit WHERE action='Regional support coverage changed'`);
    expect(audit.rows.length).toBe(1);
  });
});

describe('shared geographic scope', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users(id,email,full_name,role,plan_id,registration_profile) VALUES('gs1','gs1@example.invalid','S One','USER','free','{"country":"Ghana"}'),('gs2','gs2@example.invalid','S Two','USER','free','{"country":"Canada"}')`);
    await db.query(`INSERT INTO support_tickets(id,user_id,subject,message,priority,status) VALUES('gst-1','gs1','Ghana ticket','m','low','open'),('gst-2','gs2','Canada ticket','m','low','open')`);
  });
  afterAll(async () => {
    await db.query(`DELETE FROM support_tickets WHERE id LIKE 'gst-%'`);
    await db.query(`DELETE FROM users WHERE id LIKE 'gs_'`);
  });
  test('the map scopes KPIs and trend but keeps every country on the map', async () => {
    const res = await call('get', 'geo-map?countryCode=GH', 'ADMIN', 'admin');
    expect(res.body.scope).toEqual({countryCode: 'GH', regionCode: ''});
    expect(res.body.summary).toMatchObject({users: 1, countries: 1});
    expect(res.body.countries.some(item => item.code === 'CA')).toBe(true);
    expect(res.body.summary.thisMonth).toBe(1);
    const region = await call('get', 'geo-map?regionCode=NORTH_AMERICA', 'ADMIN', 'admin');
    expect(region.body.summary.users).toBeGreaterThanOrEqual(1);
  });
  test('Users & Teams and Support Tickets honour the same scope', async () => {
    const all = await call('get', 'directory', 'ADMIN', 'admin');
    expect(all.body.users.some(user => user.id === 'gs2')).toBe(true);
    const ghana = await call('get', 'directory?countryCode=GH', 'ADMIN', 'admin');
    expect(ghana.body.users.map(user => user.id)).toEqual(['gs1']);
    expect(ghana.body.geo.countryCode).toBe('GH');
    const na = await call('get', 'directory?regionCode=NORTH_AMERICA', 'ADMIN', 'admin');
    expect(na.body.users.some(user => user.id === 'gs2')).toBe(true);
    expect(na.body.users.some(user => user.id === 'gs1')).toBe(false);
    const tickets = await call('get', 'support-overview?countryCode=CA', 'ADMIN', 'admin');
    expect(tickets.body.tickets.map(ticket => ticket.id)).toEqual(['gst-2']);
    expect(JSON.stringify(tickets.body)).not.toContain('"country"');
    await call('get', 'directory?countryCode=zz-bad', 'ADMIN', 'admin').expect(400);
    await call('get', 'storage-overview?regionCode=INVALID', 'ADMIN', 'admin').expect(400);
  });
  test('all six operational dashboards scope rows and aggregates before pagination', async () => {
    await db.query(`INSERT INTO "SecureFile"(id,"userId",name,folder,"mimeType","sizeBytes","ownerName",scanned) VALUES('geo-file','gs1','Ghana file','Files','text/plain',1234,'S One',true);
      INSERT INTO devices(id,"userId",name,status,trust_status) VALUES('geo-device','gs1','Ghana device','ONLINE','trusted');
      INSERT INTO device_audit_logs(id,"userId",action,severity) VALUES('geo-alert','gs1','GEO_SECURITY_WARNING','WARNING');
      INSERT INTO operations_audit(id,actor_id,actor_name,action,target) VALUES('geo-audit','admin','Admin','Geography test','gs1');`);
    const files = await call('get', 'files-overview?countryCode=GH', 'ADMIN', 'admin').expect(200);
    expect(files.body.files.map(row => row.id)).toEqual(['geo-file']);
    expect(files.body.kpis.storageBytes).toBe(1234);
    const storage = await call('get', 'storage-overview?regionCode=WEST_AFRICA', 'ADMIN', 'admin').expect(200);
    expect(storage.body.kpis.usedBytes).toBe(1234);
    expect(storage.body.series.at(-1).user).toBe(1234);
    const devices = await call('get', 'devices-overview?countryCode=GH', 'ADMIN', 'admin').expect(200);
    expect(devices.body.devices.map(row => row.id)).toEqual(['geo-device']);
    expect(devices.body.kpis.devices).toBe(1);
    const security = await call('get', 'security-overview?countryCode=GH', 'ADMIN', 'admin').expect(200);
    expect(security.body.alerts.map(row => row.key)).toEqual(['audit:geo-alert']);
    const billing = await call('get', 'billing-overview?countryCode=GH', 'ADMIN', 'admin').expect(200);
    expect(billing.body.accounts.map(row => row.id)).toEqual(['gs1']);
    expect(billing.body.kpis.mrrCents).toBe(0);
    const audit = await call('get', 'audit-logs?countryCode=GH&size=100', 'ADMIN', 'admin').expect(200);
    expect(audit.body.events.some(row => row.id === 'admin:geo-audit')).toBe(true);
    expect(audit.body.events.every(row => row.id === 'admin:geo-audit' || row.id === 'device:geo-alert')).toBe(true);
    for (const endpoint of ['files-overview', 'storage-overview', 'security-overview', 'devices-overview', 'billing-overview', 'audit-logs']) {
      const empty = await call('get', `${endpoint}?countryCode=JP`, 'ADMIN', 'admin').expect(200);
      expect(JSON.stringify(empty.body)).not.toContain('geo-file');
      expect(JSON.stringify(empty.body)).not.toContain('geo-alert');
      expect(JSON.stringify(empty.body)).not.toContain('geo-device');
    }
  });
  test('separate map resource endpoints preserve scope and administrator authorization', async () => {
    for (const [resource, field] of [['countries', 'countries'], ['regions', 'regions'], ['trends', 'trend'], ['insights', 'insights'], ['support-coverage', 'coverage']]) {
      await call('get', `global-user-map/${resource}`, 'STAFF').expect(403);
      const response = await call('get', `global-user-map/${resource}?countryCode=GH`, 'ADMIN', 'admin').expect(200);
      expect(response.body.scope).toEqual({countryCode: 'GH', regionCode: ''});
      expect(Array.isArray(response.body[field])).toBe(true);
      expect(JSON.stringify(response.body)).not.toContain('example.invalid');
    }
  });
});
