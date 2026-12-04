const {geographyDatabase} = require('../lib/geo-database');
const {REGIONS, byCode, resolveCountry} = require('../lib/geo');
const {Router} = require('express');
const crypto = require('crypto');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {maskEmail} = require('./staff');
const {schemaSql, defaults} = require('../lib/operations-schema');
const {recordWorkspaceEvent} = require('../services/admin-workspace-events');
const {registerStaffCenter, createStaffSettings} = require('./staff-center');
const {registerStaffExtras} = require('./staff-extras');
const ADMIN = ['ADMIN', 'SUPER_ADMIN'];
const STAFF = [...ADMIN, 'STAFF'];
const STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'PENDING',
  'INVESTIGATING',
  'WAITING_ON_CUSTOMER',
  'IDENTITY_CHECK',
  'RESOLVED',
  'CLOSED',
];
const FILES_POLICY_DEFAULTS = {
  linkScope: 'internal',
  linkExpiryDays: 30,
  downloads: 'restricted',
  allowPublicLinks: false,
  retentionYears: 3,
  malwareScan: true,
  sensitiveReview: true,
  legalHold: false,
  changeReview: true,
};
function validateFilesPolicy(input) {
  const changes = {};
  const has = key => Object.prototype.hasOwnProperty.call(input || {}, key);
  if (has('linkScope')) {
    if (!['internal', 'team', 'public'].includes(input.linkScope))
      throw fail('Choose a default link scope.');
    changes.linkScope = input.linkScope;
  }
  if (has('linkExpiryDays')) {
    if (![7, 14, 30, 60, 90].includes(input.linkExpiryDays))
      throw fail('Choose a link expiration of 7, 14, 30, 60 or 90 days.');
    changes.linkExpiryDays = input.linkExpiryDays;
  }
  if (has('downloads')) {
    if (!['restricted', 'allowed'].includes(input.downloads))
      throw fail('Choose a download setting.');
    changes.downloads = input.downloads;
  }
  if (has('retentionYears')) {
    if (![1, 3, 7, 0].includes(input.retentionYears))
      throw fail('Choose a retention period of 1, 3 or 7 years, or indefinite.');
    changes.retentionYears = input.retentionYears;
  }
  for (const key of [
    'allowPublicLinks',
    'malwareScan',
    'sensitiveReview',
    'legalHold',
    'changeReview',
  ]) {
    if (has(key)) {
      if (typeof input[key] !== 'boolean')
        throw fail(`Set ${key} to on or off.`);
      changes[key] = input[key];
    }
  }
  if (!Object.keys(changes).length)
    throw fail('Choose at least one policy change.');
  return changes;
}
const STORAGE_POLICY_DEFAULTS = {
  defaultPlan: 'free',
  maxFileSizeMb: 250,
  inactivePolicy: 'warn80',
  deletedRetentionDays: 30,
};
function validateStoragePolicy(input) {
  const changes = {};
  const has = key => Object.prototype.hasOwnProperty.call(input || {}, key);
  if (has('defaultPlan')) {
    if (typeof input.defaultPlan !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(input.defaultPlan))
      throw fail('Choose a default plan.');
    changes.defaultPlan = input.defaultPlan;
  }
  if (has('maxFileSizeMb')) {
    if (![50, 100, 250, 500, 1024, 5120].includes(input.maxFileSizeMb))
      throw fail('Choose a file size limit from the list.');
    changes.maxFileSizeMb = input.maxFileSizeMb;
  }
  if (has('inactivePolicy')) {
    if (!['none', 'warn80', 'warn90'].includes(input.inactivePolicy))
      throw fail('Choose a quota notification threshold.');
    changes.inactivePolicy = input.inactivePolicy;
  }
  if (has('deletedRetentionDays')) {
    if (![7, 14, 30, 60, 90].includes(input.deletedRetentionDays))
      throw fail('Choose a deleted-file retention period.');
    changes.deletedRetentionDays = input.deletedRetentionDays;
  }
  if (!Object.keys(changes).length) throw fail('Choose at least one policy change.');
  return changes;
}
function validatePlanChange(input) {
  const planId = input?.planId;
  if (typeof planId !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(planId))
    throw fail('Choose a plan.');
  const raw = input.changes || {};
  const changes = {};
  const number = (key, label, min, max, integer = true) => {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) return;
    const value = raw[key];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      (integer && !Number.isInteger(value))
    )
      throw fail(`Enter a valid ${label}.`);
    changes[key] = value;
  };
  number('storageGb', 'storage limit (1 to 100,000 GB)', 1, 100000);
  number('deviceLimit', 'device limit (1 to 100,000)', 1, 100000);
  number('recoveryCaseLimit', 'recovery case limit (1 to 100,000)', 1, 100000);
  number('priceCents', 'monthly price (0 to 1,000,000 cents)', 0, 1000000);
  if (!Object.keys(changes).length) throw fail('Choose at least one plan change.');
  return {planId, changes};
}
const SESSION_POLICY_DEFAULTS = {
  idleTimeoutMinutes: 30,
  requireTrustedDevices: false,
  maxSessionsPerUser: 10,
  newDeviceVerification: true,
};
function validateSessionPolicy(input) {
  const changes = {};
  const has = key => Object.prototype.hasOwnProperty.call(input || {}, key);
  if (has('idleTimeoutMinutes')) {
    if (![5, 15, 30, 60, 120, 480].includes(input.idleTimeoutMinutes))
      throw fail('Choose an idle timeout from the list.');
    changes.idleTimeoutMinutes = input.idleTimeoutMinutes;
  }
  if (has('maxSessionsPerUser')) {
    if (![1, 3, 5, 10, 25].includes(input.maxSessionsPerUser))
      throw fail('Choose a session limit from the list.');
    changes.maxSessionsPerUser = input.maxSessionsPerUser;
  }
  for (const key of ['requireTrustedDevices', 'newDeviceVerification']) {
    if (has(key)) {
      if (typeof input[key] !== 'boolean') throw fail(`Set ${key} to on or off.`);
      changes[key] = input[key];
    }
  }
  if (!Object.keys(changes).length) throw fail('Choose at least one policy change.');
  return changes;
}
const SYSTEM_SETTINGS_DEFAULTS = {
  general: {orgName: 'iSaveCloud', supportEmail: 'support@isavecloud.com', timezone: 'UTC', language: 'en'},
  access: {mfaRequirement: 'optional'},
  notifications: {systemUpdates: true, securityAlerts: true, weeklyReports: false},
  retention: {backupDays: 30},
};
const LANGUAGES = [
  {value: 'en', label: 'English'},
  {value: 'es', label: 'Español'},
  {value: 'fr', label: 'Français'},
  {value: 'de', label: 'Deutsch'},
  {value: 'pt', label: 'Português'},
];
const TIMEZONES = [
  ['UTC', 'UTC'],
  ['America/New_York', '(UTC−05:00) Eastern Time (US & Canada)'],
  ['America/Chicago', '(UTC−06:00) Central Time (US & Canada)'],
  ['America/Denver', '(UTC−07:00) Mountain Time (US & Canada)'],
  ['America/Los_Angeles', '(UTC−08:00) Pacific Time (US & Canada)'],
  ['America/Sao_Paulo', '(UTC−03:00) Brasília'],
  ['Europe/London', '(UTC+00:00) London'],
  ['Europe/Paris', '(UTC+01:00) Paris, Berlin, Madrid'],
  ['Africa/Lagos', '(UTC+01:00) Lagos'],
  ['Africa/Accra', '(UTC+00:00) Accra'],
  ['Africa/Johannesburg', '(UTC+02:00) Johannesburg'],
  ['Asia/Dubai', '(UTC+04:00) Dubai'],
  ['Asia/Kolkata', '(UTC+05:30) Mumbai, New Delhi'],
  ['Asia/Singapore', '(UTC+08:00) Singapore'],
  ['Asia/Tokyo', '(UTC+09:00) Tokyo'],
  ['Australia/Sydney', '(UTC+10:00) Sydney'],
].map(([value, label]) => ({value, label}));
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const fail = (message, status = 400) =>
  Object.assign(new Error(message), {status});
const text = (value, max, label) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw fail(`Enter a valid ${label} (up to ${max} characters).`);
  return value.trim();
};
const isAdmin = req =>
  ADMIN.includes(String(req.user?.role || '').toUpperCase());
const actor = req => String(req.user?.id || req.auth?.userId || '');
// v8.2: granting Administrator access or changing an Administrator account is a Super Admin action.
// Set OPERATIONS_ADMIN_CHANGES_REQUIRE_SUPER_ADMIN=false to restore the previous "any admin" behaviour.
const adminChangesNeedSuperAdmin = () => String(process.env.OPERATIONS_ADMIN_CHANGES_REQUIRE_SUPER_ADMIN || 'true').toLowerCase() !== 'false';
const isSuperAdmin = req => String(req.user?.role || '').toUpperCase() === 'SUPER_ADMIN';
const LOOKUP_GRANTS_PER_HOUR = Math.max(1, Number(process.env.OPERATIONS_LOOKUP_GRANTS_PER_HOUR || 30));

function createOperationsRouter(database = pool, authenticate = requireAuth, deps = {}) {
  const router = Router();
  // Injectable so tests never open real network connections.
  const deliverEvent = deps.deliver || require('../lib/webhook-delivery').deliver;
  // Staff policy (Staff Management Center > Settings): invitation expiry, "require MFA for staff", performance targets, ID-card validity.
  const staffSettings = createStaffSettings(database);
  let schema;
  const ensure = () =>
    schema ||
    (schema = (async () => {
      const connection = await database.connect();
      try {
        await connection.query('BEGIN');
        await connection.query('SELECT pg_advisory_xact_lock(60421021)');
        await connection.query(schemaSql);
        await connection.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb");
        await connection.query('COMMIT');
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
    })().catch(error => {
      schema = null;
      throw error;
    }));
  const route = (fn, admin = false) => [
    authenticate,
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const role = String(req.user?.role || '').toUpperCase();
      if (!(admin ? ADMIN : STAFF).includes(role)) {
        // Denied attempts leave a trace (best effort: never block or alter the 403).
        ensure()
          .then(() => audit(database, req, 'Operations access denied', String(req.path || '').slice(0, 200), {method: req.method, role: role || 'NONE', required: admin ? 'ADMIN' : 'STAFF'}))
          .catch(() => {});
        return res.status(403).json({
          error: admin
            ? 'Administrator access is required.'
            : 'Staff access is required.',
        });
      }
      try {
        await ensure();
        const permissions = require('../security/operations-permissions');
        const permission = permissions.permissionForPath(req.path);
        if (!await permissions.hasPermission(database, req, permission)) {
          await audit(database, req, 'Department access denied', String(req.path).slice(0,200), {permission});
          return res.status(403).json({code: 'DEPARTMENT_PERMISSION_REQUIRED', error: `The ${permission} department permission is required.`});
        }
        // Staff Management Center > Settings > "Require MFA for staff": a STAFF account without MFA turned on is refused
        // operations tools until it turns MFA on (administrators are governed by the system-wide MFA setting instead).
        if (role === 'STAFF' && (await staffSettings.load()).requireStaffMfa) {
          const enabled = (await database.query('SELECT 1 FROM user_mfa_settings WHERE user_id::text=$1 AND enabled=true LIMIT 1', [actor(req)]).catch(() => ({rows: []}))).rows.length > 0;
          if (!enabled) {
            await audit(database, req, 'Operations access denied', String(req.path || '').slice(0, 200), {reason: 'staff MFA required'}).catch(() => {});
            return res.status(403).json({code: 'STAFF_MFA_REQUIRED', error: 'Your organization requires staff to turn on two-step verification (MFA) before using operations tools. Turn it on in your security settings, then try again.'});
          }
        }
        await fn(req, res);
      } catch (error) {
        res.status(error.status || (error.code === '23505' ? 409 : 503)).json({
          ...(error.status && typeof error.responseCode === 'string' ? {code: error.responseCode} : {}),
          error: error.status
            ? error.message
            : error.code === '23505'
            ? 'This item already exists.'
            : 'The operation could not be completed. Please retry.',
        });
      }
    },
  ];
  const transaction = async fn => {
    const connection = await database.connect();
    try {
      await connection.query('BEGIN');
      const value = await fn(connection);
      await connection.query('COMMIT');
      return value;
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  };
  const audit = (db, req, action, target, detail = {}) =>
    db.query(
      `INSERT INTO operations_audit(id,actor_id,actor_name,action,target,detail) VALUES($1,$2,$3,$4,$5,$6)`,
      [
        crypto.randomUUID(),
        actor(req),
        req.user.full_name || req.user.name || 'Operator',
        action,
        String(target),
        JSON.stringify(detail),
      ],
    );
  const account = async (db, id, req) => {
    const result = await db.query(
      'SELECT id::text AS id,role FROM users WHERE id::text=$1 AND account_deleted_at IS NULL FOR UPDATE',
      [id],
    );
    if (!result.rows.length) throw fail('Account not found.', 404);
    const user = result.rows[0];
    if (user.id === actor(req))
      throw fail('Use your own account settings to change your account.', 409);
    if (
      !['USER', 'STAFF', 'ADMIN'].includes(
        String(user.role || 'USER').toUpperCase(),
      )
    )
      throw fail(
        'This privileged account requires a separate access-management process.',
        403,
      );
    return user;
  };
  router.get(
    '/operations/summary',
    ...route(async (req, res) => {
      const [records, settings, auditRows] = await Promise.all([
        database.query(
          `SELECT * FROM operations_records WHERE kind <> 'draft' OR owner_id=$1 ORDER BY created_at DESC LIMIT 100`,
          [actor(req)],
        ),
        database.query(
          `SELECT value,updated_at FROM operations_settings WHERE key='policies'`,
        ),
        isAdmin(req)
          ? database.query(
              'SELECT id,actor_name AS actor,action,target,created_at AS time FROM operations_audit ORDER BY created_at DESC LIMIT 100',
            )
          : Promise.resolve({rows: []}),
      ]);
      // Which department permissions this caller holds, so screens can skip views the API would refuse.
      const ownPermissions = require('../security/operations-permissions');
      const departments = isAdmin(req)
        ? [...ownPermissions.PERMISSIONS]
        : (
            await database.query(`SELECT to_jsonb(u)->'operations_permissions' AS permissions FROM users u WHERE id::text=$1`, [String(req.auth?.userId || req.user?.id)])
          ).rows[0]?.permissions;
      // Webhook configuration belongs only to administrators.
      res.json({
        departments: Array.isArray(departments) ? ['support', ...departments.filter(item => item !== 'support')] : ['support'],
        records: records.rows.filter(
          row => isAdmin(req) || row.kind !== 'webhook',
        ),
        policies: {...defaults, ...settings.rows[0]?.value},
        audit: auditRows.rows,
        admin: isAdmin(req),
        user: {
          id: actor(req),
          name: req.user.full_name || req.user.name,
          role: req.user.role,
        },
      });
    }),
  );
  router.get(
    '/operations/users',
    ...route(async (req, res) => {
      const q = String(req.query.q || '')
        .trim()
        .slice(0, 160);
      const rows = (
        await database.query(
          `SELECT id::text AS id,email,COALESCE(full_name,name,'Customer') AS name,role,plan_id,
      COALESCE(storage_limit_gb,CASE WHEN plan_id='enterprise' THEN 110 WHEN plan_id='pro' THEN 20 WHEN plan_id='basic' THEN 10 ELSE 3 END) AS "quotaGb",
      operations_suspended AS suspended,COALESCE((to_jsonb(users)->>'email_verified')::boolean,false) AS verified
      FROM users WHERE account_deleted_at IS NULL AND ($1='' OR position(lower($1) in lower(email))>0 OR id::text=$1 OR position(lower($1) in lower(COALESCE(full_name,name,'')))>0) ORDER BY email LIMIT 100`,
          [q],
        )
      ).rows;
      res.json({
        users: rows.map(row =>
          isAdmin(req)
            ? row
            : {...row, email: maskEmail(row.email), name: 'Customer'},
        ),
      });
    }),
  );
  router.patch(
    '/operations/users/:id',
    ...route(async (req, res) => {
      const body = req.body || {};
      if (!['role', 'plan', 'quota', 'access', 'team'].includes(body.action))
        throw fail('Select an account action.');
      await transaction(async db => {
        const target = await account(db, req.params.id, req);
        if (adminChangesNeedSuperAdmin() && !isSuperAdmin(req)) {
          const targetRole = String(target.role || 'USER').toUpperCase();
          if (targetRole === 'ADMIN' || (body.action === 'role' && body.value === 'ADMIN')) {
            // Persist the denial outside the transaction that is about to roll back.
            await audit(database, req, 'Administrator change denied', req.params.id, {action: body.action, targetRole}).catch(() => {});
            throw fail('Only a Super Admin can grant Administrator access or change an Administrator account.', 403);
          }
        }
        if (body.action === 'role') {
          if (!['USER', 'STAFF', 'ADMIN'].includes(body.value))
            throw fail('Select User, Staff, or Admin.');
          await db.query('UPDATE users SET role=$1 WHERE id::text=$2', [
            body.value,
            req.params.id,
          ]);
          if (body.value === 'USER') {
            // Leaving staff ends their staff ID card at once (verification also checks the live role, this makes the record say so).
            const revoked = await db.query(
              `UPDATE operations_records SET status='REVOKED' WHERE kind='staff_id_card' AND status='ACTIVE' AND payload->>'userId'=$1 RETURNING payload->>'serial' AS serial`,
              [String(req.params.id)],
            );
            for (const card of revoked.rows) await audit(db, req, 'Staff ID card revoked', req.params.id, {serial: card.serial, reason: 'staff role removed'});
          }
          await db.query(
            'UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL',
            [req.params.id],
          );
        } else if (body.action === 'team') {
          if (body.value === null) {
            await db.query('DELETE FROM operations_user_teams WHERE user_id=$1', [
              req.params.id,
            ]);
          } else {
            const team = await db.query(
              'SELECT id FROM operations_teams WHERE id=$1',
              [String(body.value)],
            );
            if (!team.rows.length) throw fail('Select an existing team.');
            await db.query(
              `INSERT INTO operations_user_teams(user_id,team_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET team_id=EXCLUDED.team_id`,
              [req.params.id, String(body.value)],
            );
          }
        } else if (body.action === 'plan') {
          const plan = await db.query('SELECT id FROM plans WHERE id=$1', [
            String(body.value),
          ]);
          if (!plan.rows.length) throw fail('Select an existing plan.');
          await db.query('UPDATE users SET plan_id=$1 WHERE id::text=$2', [
            body.value,
            req.params.id,
          ]);
        } else if (body.action === 'quota') {
          if (
            typeof body.value !== 'number' ||
            !Number.isFinite(body.value) ||
            body.value < 0.1 ||
            body.value > 100000
          )
            throw fail('Enter a quota between 0.1 and 100,000 GB.');
          await db.query(
            'UPDATE users SET storage_limit_gb=$1 WHERE id::text=$2',
            [body.value, req.params.id],
          );
        } else {
          if (typeof body.value !== 'boolean')
            throw fail('Select the account access status.');
          await db.query(
            'UPDATE users SET operations_suspended=$1 WHERE id::text=$2',
            [!body.value, req.params.id],
          );
          if (!body.value)
            await db.query(
              'UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1',
              [req.params.id],
            );
        }
        await audit(db, req, `Account ${body.action} changed`, req.params.id, {
          value: body.value,
        });
        const targetRole = String(target.role || 'USER').toUpperCase();
        const eventType = body.action === 'role'
          ? 'USER_ROLE_CHANGED'
          : body.action === 'access'
          ? (body.value ? 'USER_ACCESS_RESTORED' : 'USER_SUSPENDED')
          : body.action === 'team'
          ? (targetRole === 'STAFF' ? 'STAFF_ASSIGNED' : 'USER_TEAM_CHANGED')
          : null;
        if (eventType) await recordWorkspaceEvent(db, {
          eventType,
          sourceModule: 'USER_MANAGEMENT',
          actorId: actor(req),
          targetId: req.params.id,
          payload: body.action === 'role'
            ? {previousRole: targetRole, role: String(body.value)}
            : body.action === 'access'
            ? {suspended: !body.value}
            : {teamChanged: true},
        });
      });
      res.json({ok: true});
    }, true),
  );
  // Geographic scope shared by the map and the pages it links to (countryCode / regionCode).
  const geoScope = query => {
    const countryCode = /^[A-Za-z]{2}$/.test(String(query.countryCode || '')) ? String(query.countryCode).toUpperCase() : '';
    const regionCode = Object.prototype.hasOwnProperty.call(REGIONS, String(query.regionCode || '')) ? String(query.regionCode) : '';
    if (query.countryCode && !countryCode) throw fail('Choose a two-letter country code.');
    if (query.regionCode && !regionCode) throw fail('Choose a recognized region code.');
    const active = Boolean(countryCode || regionCode);
    return {
      countryCode,
      regionCode,
      active,
      matches: country => {
        if (!active) return true;
        const entry = resolveCountry(country);
        if (countryCode) return entry?.code === countryCode;
        return (entry?.region || 'OTHER') === regionCode;
      },
    };
  };
  router.get(
    '/operations/directory',
    ...route(async (req, res) => {
      const geo = geoScope(req.query);
      const users = (
        await database.query(
          `SELECT to_jsonb(u)->'registration_profile'->>'country' AS country,u.id::text AS id,u.email,COALESCE(u.full_name,u.name,'Customer') AS name,UPPER(COALESCE(u.role,'USER')) AS role,
      u.operations_suspended AS suspended,
      COALESCE((to_jsonb(u)->>'email_verified')::boolean,false) AS verified,
      t.id AS "teamId",t.name AS team,
      (SELECT max(s.last_used_at) FROM auth_sessions s WHERE s."userId"::text=u.id::text) AS "lastActive",
      CASE WHEN UPPER(COALESCE(u.role,''))='STAFF' THEN COALESCE(to_jsonb(u)->'operations_permissions','[]'::jsonb) ELSE '[]'::jsonb END AS permissions
      FROM users u
      LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text
      LEFT JOIN operations_teams t ON t.id=ut.team_id
      WHERE u.account_deleted_at IS NULL ORDER BY u.email LIMIT 1000`,
        )
      ).rows;
      // MFA settings live in a separate table that may not exist yet.
      const mfaIds = new Set(
        (
          await database
            .query('SELECT user_id::text AS id FROM user_mfa_settings WHERE enabled=true')
            .catch(() => ({rows: []}))
        ).rows.map(row => row.id),
      );
      users.forEach(user => {
        user.mfa = mfaIds.has(user.id);
      });
      const scoped = geo.active ? users.filter(user => geo.matches(user.country)) : users;
      scoped.forEach(user => delete user.country);
      const teams = (
        await database.query(
          `SELECT t.id,t.name,count(ut.user_id)::int AS members FROM operations_teams t LEFT JOIN operations_user_teams ut ON ut.team_id=t.id GROUP BY t.id ORDER BY t.name`,
        )
      ).rows;
      const invites = (
        await database.query(
          `SELECT id,email,role,expires_at AS "expiresAt",accepted_at AS "acceptedAt" FROM operations_invitations ORDER BY expires_at DESC LIMIT 50`,
        )
      ).rows;
      res.json({users: scoped, teams, invites, geo: {countryCode: geo.countryCode, regionCode: geo.regionCode}});
    }, true),
  );
  router.post(
    '/operations/teams',
    ...route(async (req, res) => {
      const name = text(req.body?.name, 80, 'team name');
      const id = crypto.randomUUID();
      await transaction(async db => {
        await db.query(
          'INSERT INTO operations_teams(id,name,created_by) VALUES($1,$2,$3)',
          [id, name, actor(req)],
        );
        await audit(db, req, 'Team created', id, {name});
      });
      res.status(201).json({id, name});
    }, true),
  );
  router.get(
    '/operations/files-overview',
    ...route(async (req, res) => {
      const scopedDatabase = await geographyDatabase(database, geoScope(req.query));
      const admin = isAdmin(req);
      // Prisma-managed tables may not exist yet in every environment.
      const optional = async (text, params = []) => {
        try {
          return (await scopedDatabase.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return null;
          throw error;
        }
      };
      const [files, shares, teamRows, logs, scans, auditRows, setting, pending] =
        await Promise.all([
          optional(
            `SELECT f.id,f.name,f.folder,f."mimeType",f."sizeBytes",f."ownerName",f."userId",f.sensitivity,f.status,f.scanned,f.shared,f."updatedAt",f."createdAt",
              u.email AS "ownerEmail",t.name AS team
             FROM "SecureFile" f
             LEFT JOIN users u ON u.id::text=f."userId"
             LEFT JOIN operations_user_teams ut ON ut.user_id=f."userId"
             LEFT JOIN operations_teams t ON t.id=ut.team_id
             WHERE f.status IN ('ACTIVE','QUARANTINED') ORDER BY f."updatedAt" DESC LIMIT 500`,
          ),
          optional(
            `SELECT id,"resourceName","recipientEmail","accessPolicy",status,"expiresAt","downloadAllowed","otpRequired","createdById","createdAt","accessCount" FROM "SecureShare" ORDER BY "createdAt" DESC LIMIT 1000`,
          ),
          optional('SELECT id,name FROM operations_teams ORDER BY name'),
          optional(
            `SELECT l.id,l.action,l."actorName",l."createdAt",l.metadata,f.name AS "fileName"
             FROM "FileActivityLog" l LEFT JOIN "SecureFile" f ON f.id=l."fileId"
             WHERE l.action IN ('SECURE_SHARE_CREATED','SHARE_CREATED','SHARE_REVOKED','SHARE_EXTENDED','FILE_REQUEST_CREATED')
             ORDER BY l."createdAt" DESC LIMIT 8`,
          ),
          optional(
            `SELECT max("createdAt") AS "lastScanAt" FROM "FileActivityLog" WHERE action IN ('MALWARE_SCAN_COMPLETED','VAULT_SCAN_COMPLETED')`,
          ),
          admin
            ? optional(
                `SELECT id,actor_name AS actor,action,target,created_at AS time FROM operations_audit ORDER BY created_at DESC LIMIT 6`,
              )
            : Promise.resolve([]),
          optional(`SELECT value FROM operations_settings WHERE key='files_policy'`),
          optional(
            `SELECT id,owner_id AS "ownerId",owner_name AS "requestedBy",payload,status,created_at AS "createdAt" FROM operations_records WHERE kind='policy_change' AND status='PENDING' AND COALESCE(payload->>'scope','files')='files' ORDER BY created_at DESC LIMIT 10`,
          ),
        ]);
      const now = Date.now();
      const monthAgo = now - 30 * 24 * 3600 * 1000;
      const sharesList = shares || [];
      const active = share =>
        share.status === 'ACTIVE' && new Date(share.expiresAt).getTime() > now;
      // A public link has no named recipient: anyone holding the link can open it.
      const isPublic = share => !String(share.recipientEmail || '').trim();
      const risky = share =>
        isPublic(share) &&
        (share.downloadAllowed ||
          new Date(share.expiresAt).getTime() -
            new Date(share.createdAt).getTime() >
            30 * 24 * 3600 * 1000);
      const rows = (files || []).map(file => {
        const fileShares = sharesList.filter(
          share =>
            share.resourceName === file.name &&
            String(share.createdById || '') === String(file.userId),
        );
        const live = fileShares.filter(active);
        const publicLive = live.filter(isPublic);
        const scope = publicLive.length
          ? 'Public Link'
          : live.length || file.shared
          ? 'Shared'
          : 'Restricted';
        const ext = (file.name.split('.').pop() || '').toUpperCase();
        return {
          id: file.id,
          name: file.name,
          type: ext.length <= 5 ? ext : file.mimeType,
          owner: admin
            ? file.ownerEmail || file.ownerName
            : maskEmail(file.ownerEmail || 'unknown@example.com'),
          team: file.team || null,
          location: file.folder,
          sizeBytes: Number(file.sizeBytes) || 0,
          scope,
          risky: publicLive.some(risky),
          scan:
            file.status === 'QUARANTINED'
              ? 'Quarantined'
              : file.scanned
              ? 'Clean'
              : 'Pending',
          sensitivity: file.sensitivity,
          modifiedAt: file.updatedAt,
          shares: live.map(share => ({
            id: share.id,
            public: isPublic(share),
            risky: risky(share),
            accessPolicy: share.accessPolicy,
            expiresAt: share.expiresAt,
            downloadAllowed: share.downloadAllowed,
            accessCount: share.accessCount,
          })),
        };
      });
      const liveShares = sharesList.filter(active);
      const publicShares = liveShares.filter(isPublic);
      const recent = share => new Date(share.createdAt).getTime() > monthAgo;
      const stored = rows.filter(row => row.scan !== 'Quarantined').length;
      res.json({
        available: files !== null,
        kpis: {
          files: stored,
          filesLast30Days: (files || []).filter(
            file => new Date(file.createdAt).getTime() > monthAgo,
          ).length,
          storageBytes: rows.reduce((sum, row) => sum + row.sizeBytes, 0),
          sharedLinks: liveShares.length,
          sharedLinksLast30Days: liveShares.filter(recent).length,
          publicLinks: publicShares.length,
          publicLinksLast30Days: publicShares.filter(recent).length,
          riskyLinks: publicShares.filter(risky).length,
          quarantine: rows.length - stored,
        },
        files: rows,
        teams: teamRows || [],
        activity: (logs || []).map(log => ({
          id: log.id,
          action: log.action,
          actor: admin ? log.actorName : 'Customer',
          file: log.fileName || log.metadata?.resourceName || null,
          time: log.createdAt,
        })),
        scan: {
          lastScanAt: scans?.[0]?.lastScanAt || null,
          scanned: (files || []).filter(file => file.scanned).length,
          total: (files || []).length,
        },
        policy: {...FILES_POLICY_DEFAULTS, ...setting?.[0]?.value},
        pending: admin ? pending || [] : [],
        audit: auditRows || [],
        admin,
      });
    }),
  );
  router.patch(
    '/operations/files/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      if (!['quarantine', 'release'].includes(action))
        throw fail('Choose quarantine or release.');
      await transaction(async db => {
        const result = await db.query(
          `UPDATE "SecureFile" SET status=$1,"updatedAt"=NOW() WHERE id=$2 AND status=$3 RETURNING name`,
          action === 'quarantine'
            ? ['QUARANTINED', req.params.id, 'ACTIVE']
            : ['ACTIVE', req.params.id, 'QUARANTINED'],
        );
        if (!result.rows.length)
          throw fail(
            action === 'quarantine'
              ? 'Only active files can be quarantined.'
              : 'This file is not quarantined.',
            409,
          );
        await audit(
          db,
          req,
          action === 'quarantine' ? 'File quarantined' : 'File released',
          req.params.id,
          {file: result.rows[0].name},
        );
      });
      res.json({ok: true});
    }, true),
  );
  router.patch(
    '/operations/shares/:id',
    ...route(async (req, res) => {
      if (req.body?.action !== 'revoke') throw fail('Choose revoke.');
      await transaction(async db => {
        const result = await db.query(
          `UPDATE "SecureShare" SET status='REVOKED',"updatedAt"=NOW() WHERE id=$1 AND status='ACTIVE' RETURNING "resourceName"`,
          [req.params.id],
        );
        if (!result.rows.length) throw fail('This link is not active.', 409);
        await audit(db, req, 'Share link revoked', req.params.id, {
          resource: result.rows[0].resourceName,
        });
      });
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/storage-overview',
    ...route(async (req, res) => {
      const scopedDatabase = await geographyDatabase(database, geoScope(req.query));
      const rangeDays = [7, 30, 90, 365].includes(Number(req.query.days))
        ? Number(req.query.days)
        : 30;
      const forecastDays = [30, 60, 90].includes(Number(req.query.forecast))
        ? Number(req.query.forecast)
        : 90;
      const optional = async (text, params = []) => {
        try {
          return (await scopedDatabase.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return null;
          throw error;
        }
      };
      const category = `CASE WHEN status='QUARANTINED' THEN 'other' WHEN shared THEN 'shared' WHEN folder ILIKE '%backup%' THEN 'backups' ELSE 'user' END`;
      const [accounts, plans, usage, daily, before, growth, setting, pending] =
        await Promise.all([
          optional(
            `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,'Customer') AS name,COALESCE(u.plan_id,'free') AS plan,
              COALESCE(u.storage_limit_gb,p.storage_gb,3)::float AS "quotaGb"
             FROM users u LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free')
             WHERE u.account_deleted_at IS NULL`,
          ),
          optional(
            `SELECT id,name,tier,price_cents AS "priceCents",storage_gb AS "storageGb",device_limit AS "deviceLimit",recovery_case_limit AS "recoveryCaseLimit",evidence_export_level AS "evidenceExport" FROM plans WHERE COALESCE(is_active,true) ORDER BY price_cents`,
          ),
          optional(
            `SELECT "userId",sum("sizeBytes")::float AS bytes FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED') GROUP BY "userId"`,
          ),
          optional(
            `SELECT date_trunc('day',"createdAt")::date::text AS day,${category} AS category,sum("sizeBytes")::float AS bytes
             FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED') AND "createdAt">=NOW()-make_interval(days => $1::int) GROUP BY 1,2`,
            [rangeDays],
          ),
          optional(
            `SELECT ${category} AS category,sum("sizeBytes")::float AS bytes FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED') AND "createdAt"<NOW()-make_interval(days => $1::int) GROUP BY 1`,
            [rangeDays],
          ),
          optional(
            `SELECT COALESCE(sum("sizeBytes") FILTER (WHERE "createdAt">=NOW()-make_interval(days => $1::int)),0)::float AS recent,
                    COALESCE(sum("sizeBytes") FILTER (WHERE "createdAt"<NOW()-make_interval(days => $1::int) AND "createdAt">=NOW()-make_interval(days => 2*$1::int)),0)::float AS previous
             FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED')`,
            [forecastDays],
          ),
          optional(`SELECT value FROM operations_settings WHERE key='storage_policy'`),
          optional(
            `SELECT id,owner_id AS "ownerId",owner_name AS "requestedBy",payload,created_at AS "createdAt" FROM operations_records WHERE kind='policy_change' AND status='PENDING' AND payload->>'scope' IN ('storage','plan') ORDER BY created_at DESC LIMIT 10`,
          ),
        ]);
      const GB = 1024 ** 3;
      const usedBy = new Map((usage || []).map(row => [row.userId, row.bytes]));
      const accountRows = (accounts || []).map(account => {
        const usedBytes = usedBy.get(account.id) || 0;
        const quotaBytes = account.quotaGb * GB;
        return {
          ...account,
          usedBytes,
          percent: quotaBytes ? (usedBytes / quotaBytes) * 100 : 0,
        };
      });
      const capacityBytes = accountRows.reduce(
        (sum, row) => sum + row.quotaGb * GB,
        0,
      );
      // Every stored file counts, including files whose owner id no longer matches an account.
      const usedBytes = (usage || []).reduce((sum, row) => sum + row.bytes, 0);
      const percentUsed = capacityBytes ? (usedBytes / capacityBytes) * 100 : 0;
      // Cumulative stored bytes per day by category, starting from what existed before the range.
      const keys = ['user', 'shared', 'backups', 'other'];
      const running = Object.fromEntries(keys.map(key => [key, 0]));
      (before || []).forEach(row => {
        running[row.category] = row.bytes;
      });
      const byDay = new Map();
      (daily || []).forEach(row => {
        if (!byDay.has(row.day)) byDay.set(row.day, {});
        byDay.get(row.day)[row.category] = row.bytes;
      });
      const series = [];
      for (let i = rangeDays - 1; i >= 0; i -= 1) {
        const day = new Date(Date.now() - i * 24 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        const add = byDay.get(day) || {};
        keys.forEach(key => {
          running[key] += add[key] || 0;
        });
        series.push({day, ...running});
      }
      const recent = growth?.[0]?.recent || 0;
      const previous = growth?.[0]?.previous || 0;
      const projectedBytes = usedBytes + recent;
      const health =
        percentUsed >= 85 ? 'Critical' : percentUsed >= 70 ? 'Elevated' : 'Normal';
      const planRows = (plans || []).map(plan => {
        const members = accountRows.filter(row => row.plan === plan.id);
        const allocatedGb = members.reduce((sum, row) => sum + row.quotaGb, 0);
        return {
          ...plan,
          accounts: members.length,
          allocatedGb,
          avgUtilization: members.length
            ? members.reduce((sum, row) => sum + row.percent, 0) / members.length
            : 0,
        };
      });
      res.json({
        available: accounts !== null,
        rangeDays,
        forecastDays,
        kpis: {
          capacityBytes,
          usedBytes,
          availableBytes: Math.max(0, capacityBytes - usedBytes),
          percentUsed,
          nearLimit: accountRows.filter(row => row.percent >= 90).length,
        },
        series,
        health: {
          status: health,
          message:
            health === 'Normal'
              ? 'Storage usage is healthy. No immediate action required.'
              : health === 'Elevated'
              ? 'Usage is rising. Review accounts near their limits.'
              : 'Allocated capacity is nearly consumed. Act now.',
        },
        forecast: {
          days: forecastDays,
          growthBytes: recent,
          projectedBytes,
          capacityBytes,
          changePercent: previous > 0 ? ((recent - previous) / previous) * 100 : null,
        },
        plans: planRows,
        alerts: accountRows
          .filter(row => row.percent >= 80)
          .sort((a, b) => b.percent - a.percent)
          .slice(0, 10)
          .map(row => ({
            ...row,
            email: maskEmail(row.email),
            fullEmail: row.email,
            severity: row.percent >= 95 ? 'Critical' : 'Warning',
          })),
        policy: {...STORAGE_POLICY_DEFAULTS, ...setting?.[0]?.value},
        pending: pending || [],
      });
    }, true),
  );
  router.get(
    '/operations/security-overview',
    ...route(async (req, res) => {
      const scopedDatabase = await geographyDatabase(database, geoScope(req.query));
      const days = [7, 30, 90].includes(Number(req.query.days))
        ? Number(req.query.days)
        : 30;
      const optional = async (text, params = []) => {
        try {
          return (await scopedDatabase.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return null;
          throw error;
        }
      };
      // Events look back two windows so each KPI can be compared with the previous period.
      const [audit, reuse, quarantined, quarantineOps, states, mfa, users, privileged, sessions, files, shares, filePolicy] =
        await Promise.all([
          optional(
            `SELECT a.id::text AS id,a.action,UPPER(a.severity) AS severity,a."createdAt" AS time,a."ipAddress" AS ip,u.email
             FROM device_audit_logs a LEFT JOIN users u ON u.id::text=a."userId"::text
             WHERE a."createdAt">=NOW()-make_interval(days => 2*$1::int) AND a.action NOT ILIKE '%HEARTBEAT%'
             ORDER BY a."createdAt" DESC LIMIT 2000`,
            [days],
          ),
          optional(
            `SELECT s.id::text AS id,s.reuse_detected_at AS time,s.ip_address AS ip,u.email
             FROM auth_sessions s LEFT JOIN users u ON u.id::text=s."userId"::text
             WHERE s.reuse_detected_at>=NOW()-make_interval(days => 2*$1::int) ORDER BY s.reuse_detected_at DESC LIMIT 500`,
            [days],
          ),
          optional(
            `SELECT f.id,f.name,f."updatedAt" AS time,u.email FROM "SecureFile" f LEFT JOIN users u ON u.id::text=f."userId" WHERE f.status='QUARANTINED' ORDER BY f."updatedAt" DESC LIMIT 200`,
          ),
          optional(
            `SELECT created_at AS time FROM operations_audit WHERE action='File quarantined' AND created_at>=NOW()-make_interval(days => 2*$1::int)`,
            [days],
          ),
          optional('SELECT alert_key,status,updated_by,updated_at FROM operations_alert_status'),
          optional('SELECT count(*)::int AS n FROM user_mfa_settings WHERE enabled=true'),
          optional('SELECT count(*)::int AS n FROM users WHERE account_deleted_at IS NULL'),
          optional(
            `SELECT count(*)::int AS n FROM users WHERE account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('ADMIN','SUPER_ADMIN','DATABASE_ADMIN','STAFF')`,
          ),
          optional(
            `SELECT count(*)::int AS live,count(*) FILTER (WHERE reuse_detected_at IS NOT NULL)::int AS flagged FROM auth_sessions WHERE revoked_at IS NULL AND expires_at>NOW()`,
          ),
          optional(
            `SELECT count(*)::int AS total,count(*) FILTER (WHERE encrypted AND scanned)::int AS protected,count(*) FILTER (WHERE encrypted)::int AS encrypted FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED')`,
          ),
          optional(
            `SELECT count(*)::int AS n FROM "SecureShare" WHERE status='ACTIVE' AND "expiresAt">NOW() AND COALESCE(TRIM("recipientEmail"),'')=''`,
          ),
          optional(`SELECT value FROM operations_settings WHERE key='files_policy'`),
        ]);
      const now = Date.now();
      const windowMs = days * 24 * 3600 * 1000;
      const inCurrent = time => now - new Date(time).getTime() < windowMs;
      const SEVERITY = {CRITICAL: 'Critical', ERROR: 'High', WARNING: 'Medium'};
      const statusOf = new Map(
        (states || []).map(row => [row.alert_key, row]),
      );
      const titleOf = action =>
        action
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/^./, letter => letter.toUpperCase());
      const alerts = [
        ...(audit || [])
          .filter(row => SEVERITY[row.severity])
          .map(row => ({
            key: `audit:${row.id}`,
            type: 'audit',
            time: row.time,
            title: titleOf(row.action),
            user: row.email,
            source: row.ip || 'Device activity',
            severity: SEVERITY[row.severity],
          })),
        ...(reuse || []).map(row => ({
          key: `session:${row.id}`,
          type: 'signin',
          time: row.time,
          title: 'Refresh token reuse detected',
          user: row.email,
          source: row.ip || 'Session',
          severity: 'High',
        })),
        ...(quarantined || []).map(row => ({
          key: `file:${row.id}`,
          type: 'file',
          time: row.time,
          title: `File quarantined: ${row.name}`,
          user: row.email,
          source: 'File scan',
          severity: 'Critical',
        })),
      ]
        .map(alert => ({
          ...alert,
          status: statusOf.get(alert.key)?.status || 'OPEN',
          user: alert.user || null,
        }))
        .sort((a, b) => new Date(b.time) - new Date(a.time));
      const current = alerts.filter(alert => inCurrent(alert.time));
      const previous = alerts.filter(alert => !inCurrent(alert.time));
      const open = list => list.filter(alert => alert.status !== 'RESOLVED').length;
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      // Daily event counts by severity for the chart.
      const buckets = new Map();
      const bump = (time, level) => {
        if (!inCurrent(time)) return;
        const day = new Date(time).toISOString().slice(0, 10);
        if (!buckets.has(day))
          buckets.set(day, {critical: 0, high: 0, medium: 0, low: 0, info: 0});
        buckets.get(day)[level] += 1;
      };
      (audit || []).forEach(row =>
        bump(
          row.time,
          row.severity === 'CRITICAL'
            ? 'critical'
            : row.severity === 'ERROR'
            ? 'high'
            : row.severity === 'WARNING'
            ? 'medium'
            : 'info',
        ),
      );
      (reuse || []).forEach(row => bump(row.time, 'high'));
      (quarantineOps || []).forEach(row => bump(row.time, 'critical'));
      const series = [];
      for (let i = days - 1; i >= 0; i -= 1) {
        const day = new Date(now - i * 24 * 3600 * 1000).toISOString().slice(0, 10);
        series.push({
          day,
          ...(buckets.get(day) || {critical: 0, high: 0, medium: 0, low: 0, info: 0}),
        });
      }
      const totalUsers = users?.[0]?.n ?? 0;
      const mfaUsers = mfa?.[0]?.n ?? 0;
      const reuseNow = (reuse || []).filter(row => inCurrent(row.time)).length;
      const reusePrev = (reuse || []).length - reuseNow;
      const publicLinks = shares?.[0]?.n ?? 0;
      const policy = {...FILES_POLICY_DEFAULTS, ...filePolicy?.[0]?.value};
      res.json({
        available: audit !== null,
        days,
        kpis: {
          openAlerts: open(current),
          openAlertsChange: change(open(current), open(previous)),
          mfaPercent: totalUsers ? (mfaUsers / totalUsers) * 100 : 0,
          mfaUsers,
          totalUsers,
          riskySignIns: reuseNow,
          riskySignInsChange: change(reuseNow, reusePrev),
          protectedPercent: files?.[0]?.total
            ? (files[0].protected / files[0].total) * 100
            : null,
          files: files?.[0]?.total ?? 0,
        },
        series,
        threats: {
          signIns: reuseNow,
          downloads: null,
          publicLinks,
          malware: (quarantined || []).length,
        },
        alerts: current.slice(0, 50),
        identity: {
          mfaUsers,
          totalUsers,
          privileged: privileged?.[0]?.n ?? 0,
          liveSessions: sessions?.[0]?.live ?? 0,
          flaggedSessions: sessions?.[0]?.flagged ?? 0,
        },
        policies: [
          {
            key: 'password',
            name: 'Password Rules',
            detail: 'Enforce strong password requirements (12+ characters, mixed case, number and symbol)',
            enabled: true,
            href: null,
          },
          {
            key: 'links',
            name: 'Link Sharing',
            detail: policy.allowPublicLinks
              ? 'Public links are allowed'
              : 'Public links are off; default scope is internal',
            enabled: !policy.allowPublicLinks,
            href: '/admin/files',
          },
          {
            key: 'encryption',
            name: 'Encryption',
            detail: 'Files are stored encrypted at rest and in transit',
            enabled: !files?.[0]?.total || files[0].encrypted === files[0].total,
            href: null,
          },
          {
            key: 'dlp',
            name: 'Data Loss Prevention',
            detail: 'Flag sensitive files for review',
            enabled: policy.sensitiveReview,
            href: '/admin/files',
          },
        ],
      });
    }, true),
  );
  router.patch(
    '/operations/security-alerts',
    ...route(async (req, res) => {
      const key = String(req.body?.key || '');
      const status = req.body?.status;
      if (!/^(audit|session|file):[A-Za-z0-9_-]{1,80}$/.test(key))
        throw fail('Choose an alert.');
      if (!['OPEN', 'INVESTIGATING', 'RESOLVED'].includes(status))
        throw fail('Choose Open, Investigating or Resolved.');
      await transaction(async db => {
        await db.query(
          `INSERT INTO operations_alert_status(alert_key,status,updated_by) VALUES($1,$2,$3)
           ON CONFLICT(alert_key) DO UPDATE SET status=EXCLUDED.status,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
          [key, status, actor(req)],
        );
        await audit(db, req, `Security alert ${status.toLowerCase()}`, key);
      });
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/devices-overview',
    ...route(async (req, res) => {
      const scopedDatabase = await geographyDatabase(database, geoScope(req.query));
      const days = [7, 30, 90].includes(Number(req.query.days))
        ? Number(req.query.days)
        : 30;
      const optional = async (text, params = []) => {
        try {
          return (await scopedDatabase.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return null;
          throw error;
        }
      };
      const [devices, sessions, activity, setting, pending] = await Promise.all([
        optional(
          `SELECT d.id,d.name,d.platform,d.type,d.model,d.os_family AS "osFamily",d.os_version AS "osVersion",d.status,d.trust_status AS trust,
            d."lastSeenAt",d.last_heartbeat_at AS "heartbeatAt",d."createdAt",d."userId",u.email,loc.city,loc.country,loc.address
           FROM devices d
           LEFT JOIN users u ON u.id::text=d."userId"
           LEFT JOIN LATERAL (SELECT city,country,address FROM device_locations l WHERE l."deviceId"=d.id ORDER BY l."recordedAt" DESC LIMIT 1) loc ON true
           ORDER BY COALESCE(d."lastSeenAt",d.last_heartbeat_at,d."createdAt") DESC LIMIT 1000`,
        ),
        optional(
          `SELECT s.id,s."userId",s.created_at AS "createdAt",s.last_used_at AS "lastUsedAt",s.expires_at AS "expiresAt",s.revoked_at AS "revokedAt",
            s.user_agent AS "userAgent",s.ip_address AS ip,s.mfa_verified_at AS "mfaAt",s.reuse_detected_at AS "reuseAt",u.email,UPPER(COALESCE(u.role,'USER')) AS role
           FROM auth_sessions s LEFT JOIN users u ON u.id::text=s."userId"::text
           WHERE s.created_at>=NOW()-make_interval(days => 2*$1::int) OR (s.revoked_at IS NULL AND s.expires_at>NOW())
           ORDER BY s.last_used_at DESC NULLS LAST LIMIT 3000`,
          [days],
        ),
        optional(
          `SELECT a.id::text AS id,a.action,a."createdAt" AS time,d.name AS device,u.email
           FROM device_audit_logs a LEFT JOIN devices d ON d.id=a."deviceId" LEFT JOIN users u ON u.id::text=a."userId"::text
           WHERE a.action NOT ILIKE '%HEARTBEAT%' ORDER BY a."createdAt" DESC LIMIT 8`,
        ),
        optional(`SELECT value FROM operations_settings WHERE key='session_policy'`),
        optional(
          `SELECT id,owner_id AS "ownerId",owner_name AS "requestedBy",payload,created_at AS "createdAt" FROM operations_records WHERE kind='policy_change' AND status='PENDING' AND payload->>'scope'='session' ORDER BY created_at DESC LIMIT 10`,
        ),
      ]);
      const now = Date.now();
      const windowMs = days * 24 * 3600 * 1000;
      const live = session =>
        !session.revokedAt && new Date(session.expiresAt).getTime() > now;
      const PRIVILEGED = ['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN', 'STAFF'];
      const reasonOf = session =>
        session.reuseAt
          ? 'Refresh token reuse detected'
          : PRIVILEGED.includes(session.role) && !session.mfaAt
          ? 'Privileged account without MFA'
          : null;
      const clientOf = ua => {
        const text = String(ua || '');
        if (/okhttp/i.test(text)) return 'Android app';
        if (/Expo|CFNetwork|Darwin/i.test(text)) return 'iOS app';
        if (/curl/i.test(text)) return 'curl';
        if (/^node/i.test(text)) return 'Node client';
        const os = /Windows/i.test(text)
          ? 'Windows'
          : /Android/i.test(text)
          ? 'Android'
          : /iPhone|iPad|iOS/i.test(text)
          ? 'iOS'
          : /Mac OS/i.test(text)
          ? 'macOS'
          : /Linux/i.test(text)
          ? 'Linux'
          : '';
        const browser = /Edg\//.test(text)
          ? 'Edge'
          : /Chrome\//.test(text)
          ? 'Chrome'
          : /Firefox\//.test(text)
          ? 'Firefox'
          : /Safari\//.test(text)
          ? 'Safari'
          : '';
        return browser ? `${browser}${os ? ` on ${os}` : ''}` : text.slice(0, 40) || 'Unknown client';
      };
      const sessionRows = (sessions || []).map(session => ({
        ...session,
        client: clientOf(session.userAgent),
        reason: reasonOf(session),
        live: live(session),
        current: session.id === req.auth?.sessionId,
      }));
      const liveSessions = sessionRows.filter(session => session.live);
      const created = list =>
        list.filter(session => now - new Date(session.createdAt).getTime() < windowMs);
      const createdPrev = list =>
        list.filter(session => {
          const age = now - new Date(session.createdAt).getTime();
          return age >= windowMs && age < 2 * windowMs;
        });
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      const riskySessions = sessionRows.filter(session => session.reason);
      const riskNow = created(riskySessions).length;
      const riskPrev = createdPrev(riskySessions).length;
      const deviceRows = (devices || []).map(device => {
        const lastSeen = device.lastSeenAt || device.heartbeatAt;
        const trust = String(device.trust || '').toLowerCase();
        return {
          id: device.id,
          name: device.name,
          owner: device.email || 'Unassigned',
          userId: device.userId,
          platform:
            [device.osFamily, device.osVersion].filter(Boolean).join(' ') ||
            device.platform ||
            device.type ||
            'Unknown',
          model: device.model,
          trust:
            trust === 'trusted'
              ? 'Trusted'
              : trust === 'untrusted' || trust === 'revoked'
              ? 'Untrusted'
              : 'Pending',
          status:
            String(device.status || 'OFFLINE').charAt(0) +
            String(device.status || 'OFFLINE').slice(1).toLowerCase(),
          lastSeen: lastSeen || null,
          createdAt: device.createdAt,
          location:
            [device.city, device.country].filter(Boolean).join(', ') ||
            device.address ||
            null,
        };
      });
      const devicesNow = deviceRows.filter(
        device => now - new Date(device.createdAt).getTime() < windowMs,
      ).length;
      const devicesPrev = deviceRows.filter(device => {
        const age = now - new Date(device.createdAt).getTime();
        return age >= windowMs && age < 2 * windowMs;
      }).length;
      // High-risk sessions created per day, plus a 7-day trailing average.
      const perDay = new Map();
      created(riskySessions).forEach(session => {
        const day = new Date(session.createdAt).toISOString().slice(0, 10);
        perDay.set(day, (perDay.get(day) || 0) + 1);
      });
      const series = [];
      for (let i = days - 1; i >= 0; i -= 1) {
        const day = new Date(now - i * 24 * 3600 * 1000).toISOString().slice(0, 10);
        series.push({day, count: perDay.get(day) || 0});
      }
      series.forEach((point, index) => {
        const slice = series.slice(Math.max(0, index - 6), index + 1);
        point.average = slice.reduce((sum, item) => sum + item.count, 0) / slice.length;
      });
      res.json({
        available: devices !== null,
        days,
        kpis: {
          devices: deviceRows.length,
          devicesChange: change(devicesNow, devicesPrev),
          devicesNew: devicesNow,
          activeSessions: liveSessions.length,
          sessionsChange: change(created(sessionRows).length, createdPrev(sessionRows).length),
          untrusted: deviceRows.filter(device => device.trust !== 'Trusted').length,
          highRisk: riskySessions.filter(session => session.live).length,
          highRiskChange: change(riskNow, riskPrev),
        },
        devices: deviceRows,
        series,
        riskSessions: riskySessions
          .filter(session => session.live)
          .slice(0, 50)
          .map(session => ({
            id: session.id,
            email: session.email,
            client: session.client,
            ip: session.ip,
            lastUsedAt: session.lastUsedAt,
            reason: session.reason,
            current: session.current,
          })),
        activity: (activity || []).map(item => ({
          id: item.id,
          action: item.action,
          time: item.time,
          device: item.device,
          email: item.email ? maskEmail(item.email) : null,
        })),
        policy: {...SESSION_POLICY_DEFAULTS, ...setting?.[0]?.value},
        pending: pending || [],
        sessions: liveSessions.slice(0, 200).map(session => ({
          id: session.id,
          email: session.email,
          client: session.client,
          ip: session.ip,
          lastUsedAt: session.lastUsedAt,
          createdAt: session.createdAt,
          reason: session.reason,
          current: session.current,
        })),
      });
    }, true),
  );
  router.patch(
    '/operations/devices/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      if (!['trust', 'untrust'].includes(action))
        throw fail('Choose trust or untrust.');
      await transaction(async db => {
        const result = await db.query(
          `UPDATE devices SET trust_status=$1,"updatedAt"=NOW() WHERE id=$2 RETURNING name`,
          [action === 'trust' ? 'trusted' : 'untrusted', req.params.id],
        );
        if (!result.rows.length) throw fail('Device not found.', 404);
        await audit(
          db,
          req,
          action === 'trust' ? 'Device trusted' : 'Device marked untrusted',
          req.params.id,
          {device: result.rows[0].name},
        );
      });
      res.json({ok: true});
    }, true),
  );
  router.post(
    '/operations/devices/revoke-sessions',
    ...route(async (req, res) => {
      const ids = Array.isArray(req.body?.deviceIds)
        ? req.body.deviceIds.filter(id => typeof id === 'string').slice(0, 200)
        : [];
      if (!ids.length) throw fail('Select at least one device.');
      const revoked = await transaction(async db => {
        const owners = (
          await db.query(
            `SELECT DISTINCT "userId" FROM devices WHERE id=ANY($1::text[]) AND "userId" IS NOT NULL`,
            [ids],
          )
        ).rows
          .map(row => String(row.userId))
          .filter(id => id !== actor(req));
        if (!owners.length) return 0;
        const result = await db.query(
          `UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=ANY($1::text[]) AND revoked_at IS NULL AND expires_at>NOW() AND id<>$2 RETURNING id`,
          [owners, String(req.auth?.sessionId || '')],
        );
        await audit(db, req, 'Sessions revoked for devices', ids.join(',').slice(0, 200), {
          sessions: result.rowCount,
          accounts: owners.length,
        });
        return result.rowCount;
      });
      res.json({ok: true, revoked});
    }, true),
  );
  router.get(
    '/operations/billing-overview',
    ...route(async (req, res) => {
      const scopedDatabase = await geographyDatabase(database, geoScope(req.query));
      const months = [6, 12].includes(Number(req.query.months))
        ? Number(req.query.months)
        : 12;
      const optional = async (text, params = []) => {
        try {
          return (await scopedDatabase.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return null;
          throw error;
        }
      };
      const [plans, subs, invoices, accounts] = await Promise.all([
        optional(
          `SELECT id,name,price_cents AS "priceCents" FROM plans WHERE COALESCE(is_active,true) ORDER BY price_cents`,
        ),
        optional(
          `SELECT s.id,s.user_id AS "userId",s.plan_id AS "planId",s.status,s.provider,s.current_period_start AS "periodStart",s.current_period_end AS "periodEnd",s.created_at AS "createdAt",p.name AS "planName",COALESCE(p.price_cents,0) AS "priceCents"
           FROM subscriptions s LEFT JOIN plans p ON p.id=s.plan_id`,
        ),
        optional(
          `SELECT id,number,user_id AS "userId",customer_name AS "customerName",customer_email AS "customerEmail",plan_id AS "planId",amount_cents AS "amountCents",status,description,issued_at AS "issuedAt",due_at AS "dueAt",paid_at AS "paidAt"
           FROM operations_invoices ORDER BY issued_at DESC LIMIT 1000`,
        ),
        optional(
          `SELECT id::text AS id,email,COALESCE(full_name,name,'Customer') AS name FROM users WHERE account_deleted_at IS NULL ORDER BY email LIMIT 300`,
        ),
      ]);
      const now = new Date();
      const nowMs = now.getTime();
      const monthStart = (offset = 0) =>
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
      const subList = subs || [];
      const planNames = new Map((plans || []).map(plan => [plan.id, plan.name]));
      const covers = (sub, from, to) =>
        new Date(sub.createdAt) < to &&
        (!sub.periodEnd || new Date(sub.periodEnd) >= from);
      const isActive = sub =>
        sub.status === 'active' &&
        (!sub.periodEnd || new Date(sub.periodEnd).getTime() >= nowMs);
      // A subscription is lapsed when it is marked active but its paid period has ended.
      const isLapsed = sub =>
        (sub.status === 'active' &&
          sub.periodEnd &&
          new Date(sub.periodEnd).getTime() < nowMs) ||
        ['past_due', 'unpaid'].includes(sub.status);
      const withStatus = invoice => ({
        ...invoice,
        status:
          invoice.status === 'PENDING' && new Date(invoice.dueAt).getTime() < nowMs
            ? 'OVERDUE'
            : invoice.status,
      });
      const invoiceRows = (invoices || []).map(withStatus);
      const paid = invoiceRows.filter(invoice => invoice.status === 'PAID');
      const paidIn = (from, to) =>
        paid
          .filter(invoice => {
            const at = new Date(invoice.paidAt || invoice.issuedAt);
            return at >= from && at < to;
          })
          .reduce((sum, invoice) => sum + invoice.amountCents, 0);
      const series = [];
      for (let i = months - 1; i >= 0; i -= 1) {
        const from = monthStart(-i);
        const to = monthStart(-i + 1);
        series.push({
          month: from.toISOString().slice(0, 7),
          mrrCents: subList
            .filter(sub => covers(sub, from, to))
            .reduce((sum, sub) => sum + sub.priceCents, 0),
          paymentsCents: paidIn(from, to),
        });
      }
      const thisMonth = monthStart(0);
      const lastMonth = monthStart(-1);
      const nextMonth = monthStart(1);
      const activeSubs = subList.filter(isActive);
      const lapsedSubs = subList.filter(isLapsed);
      const mrrNow = activeSubs.reduce((sum, sub) => sum + sub.priceCents, 0);
      const mrrPrev = subList
        .filter(sub => covers(sub, lastMonth, thisMonth))
        .reduce((sum, sub) => sum + sub.priceCents, 0);
      const activePrev = subList.filter(sub => covers(sub, lastMonth, thisMonth)).length;
      const collectedNow = paidIn(thisMonth, nextMonth);
      const collectedPrev = paidIn(lastMonth, thisMonth);
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      const overdue = invoiceRows.filter(invoice => invoice.status === 'OVERDUE');
      // Payment health over the last 90 days of issued invoices (void invoices are excluded).
      const recent = invoiceRows.filter(
        invoice =>
          nowMs - new Date(invoice.issuedAt).getTime() < 90 * 24 * 3600 * 1000 &&
          invoice.status !== 'VOID',
      );
      const bucket = status => recent.filter(invoice => status.includes(invoice.status));
      const health = {
        total: recent.length,
        paid: bucket(['PAID', 'REFUND_REQUESTED', 'REFUNDED']).length,
        pending: bucket(['PENDING']).length,
        failed: bucket(['FAILED', 'OVERDUE']).length,
      };
      const upcoming = activeSubs
        .filter(sub => sub.periodEnd)
        .map(sub => new Date(sub.periodEnd))
        .sort((a, b) => a - b);
      const nextRun = upcoming[0] || null;
      const planRevenue = (plans || []).map(plan => ({
        id: plan.id,
        name: plan.name,
        mrrCents: activeSubs
          .filter(sub => sub.planId === plan.id)
          .reduce((sum, sub) => sum + sub.priceCents, 0),
        collectedCents: paid
          .filter(
            invoice =>
              invoice.planId === plan.id &&
              new Date(invoice.paidAt || invoice.issuedAt) >= thisMonth,
          )
          .reduce((sum, invoice) => sum + invoice.amountCents, 0),
      }));
      res.json({
        available: subs !== null,
        ledger: invoices !== null,
        months,
        kpis: {
          mrrCents: mrrNow,
          mrrChange: change(mrrNow, mrrPrev),
          activeSubscriptions: activeSubs.length,
          activeChange: change(activeSubs.length, activePrev),
          pastDue: overdue.length + lapsedSubs.length,
          overdueInvoices: overdue.length,
          lapsedSubscriptions: lapsedSubs.length,
          collectedCents: collectedNow,
          collectedChange: change(collectedNow, collectedPrev),
        },
        series,
        health,
        nextRun: nextRun
          ? {
              at: nextRun,
              subscriptions: upcoming.filter(
                date => date.toISOString().slice(0, 10) === nextRun.toISOString().slice(0, 10),
              ).length,
            }
          : null,
        invoices: invoiceRows.slice(0, 200),
        exceptions: invoiceRows
          .filter(invoice => ['FAILED', 'OVERDUE', 'REFUND_REQUESTED'].includes(invoice.status))
          .slice(0, 12),
        planRevenue,
        plans: (plans || []).map(plan => ({...plan, name: planNames.get(plan.id)})),
        accounts: accounts || [],
      });
    }, true),
  );
  router.post(
    '/operations/invoices',
    ...route(async (req, res) => {
      const body = req.body || {};
      const userId = text(body.userId, 150, 'customer');
      const amountCents = body.amountCents;
      if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 100000000)
        throw fail('Enter an amount between $0.01 and $1,000,000.');
      const due = new Date(`${String(body.dueDate || '')}T00:00:00Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(String(body.dueDate || '')) ||
        Number.isNaN(due.getTime()) ||
        Math.abs(due.getTime() - Date.now()) > 3 * 366 * 24 * 3600 * 1000
      )
        throw fail('Choose a valid due date.');
      const description = body.description
        ? text(body.description, 200, 'description')
        : '';
      const created = await transaction(async db => {
        const customer = (
          await db.query(
            `SELECT id::text AS id,email,COALESCE(full_name,name,'Customer') AS name FROM users WHERE id::text=$1 AND account_deleted_at IS NULL`,
            [userId],
          )
        ).rows[0];
        if (!customer) throw fail('Customer account not found.', 404);
        let planId = null;
        if (body.planId) {
          const plan = await db.query('SELECT id FROM plans WHERE id=$1', [
            String(body.planId),
          ]);
          if (!plan.rows.length) throw fail('Choose an existing plan.');
          planId = plan.rows[0].id;
        }
        const sequence = (await db.query(`SELECT nextval('operations_invoice_number') AS n`)).rows[0].n;
        const id = crypto.randomUUID();
        const number = `INV-${new Date().getUTCFullYear()}-${String(sequence).padStart(5, '0')}`;
        await db.query(
          `INSERT INTO operations_invoices(id,number,user_id,customer_name,customer_email,plan_id,amount_cents,status,description,due_at,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10)`,
          [id, number, customer.id, customer.name, customer.email, planId, amountCents, description, due.toISOString(), actor(req)],
        );
        await audit(db, req, 'Invoice created', number, {amountCents, customer: customer.id});
        return {id, number};
      });
      res.status(201).json(created);
    }, true),
  );
  router.patch(
    '/operations/invoices/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      const rules = {
        mark_paid: {from: ['PENDING', 'FAILED'], to: 'PAID', label: 'Invoice marked paid'},
        mark_failed: {from: ['PENDING'], to: 'FAILED', label: 'Invoice marked failed'},
        void: {from: ['PENDING', 'FAILED'], to: 'VOID', label: 'Invoice voided'},
        request_refund: {from: ['PAID'], to: 'REFUND_REQUESTED', label: 'Refund requested'},
        approve_refund: {from: ['REFUND_REQUESTED'], to: 'REFUNDED', label: 'Refund approved'},
        reject_refund: {from: ['REFUND_REQUESTED'], to: 'PAID', label: 'Refund rejected'},
      };
      const rule = rules[action];
      if (!rule) throw fail('Choose a valid invoice action.');
      await transaction(async db => {
        const invoice = (
          await db.query('SELECT id,number,status,created_by,refund_requested_by FROM operations_invoices WHERE id=$1 FOR UPDATE', [req.params.id])
        ).rows[0];
        if (!invoice) throw fail('Invoice not found.', 404);
        if (!rule.from.includes(invoice.status))
          throw fail(`This action is not available for a ${invoice.status.toLowerCase().replace(/_/g, ' ')} invoice.`, 409);
        // Approving a refund is a second-person decision.
        if (action === 'approve_refund' && invoice.refund_requested_by === actor(req))
          throw fail('Another administrator must approve this refund.', 403);
        await db.query(
          `UPDATE operations_invoices SET status=$1,updated_at=NOW(),paid_at=CASE WHEN $1='PAID' AND paid_at IS NULL THEN NOW() ELSE paid_at END,
             refund_requested_by=CASE WHEN $2='request_refund' THEN $3 WHEN $2='reject_refund' THEN NULL ELSE refund_requested_by END WHERE id=$4`,
          [rule.to, action, actor(req), invoice.id],
        );
        await audit(db, req, rule.label, invoice.number);
      });
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/support-overview',
    ...route(async (req, res) => {
      const slaRange = req.query.sla === '7d' ? 7 * 24 : 24;
      const admin = isAdmin(req);
      const geo = geoScope(req.query);
      const [allTickets, agentRows, categoryRows] = await Promise.all([
        database
          .query(
            `SELECT t.id,t.ticket_no AS "no",t.user_id AS "userId",t.subject,t.category,UPPER(COALESCE(t.priority,'MEDIUM')) AS priority,UPPER(COALESCE(t.status,'OPEN')) AS status,
              t.assignee_id AS "assigneeId",a.name AS "assigneeName",t.escalated_at AS "escalatedAt",t.escalated_by AS "escalatedBy",t.escalation_reason AS "escalationReason",
              t.first_response_at AS "firstResponseAt",t.resolved_at AS "resolvedAt",t.created_at AS "createdAt",t.updated_at AS "updatedAt",u.email,to_jsonb(u)->'registration_profile'->>'country' AS country
             FROM support_tickets t
             LEFT JOIN users u ON u.id::text=t.user_id
             LEFT JOIN LATERAL (SELECT COALESCE(x.full_name,x.name) AS name FROM users x WHERE x.id::text=t.assignee_id) a ON true
             WHERE t.created_at>NOW()-INTERVAL '60 days' OR UPPER(COALESCE(t.status,'OPEN')) NOT IN ('RESOLVED','CLOSED')
             ORDER BY t.updated_at DESC LIMIT 3000`,
          )
          .then(result => result.rows),
        database
          .query(
            `SELECT u.id::text AS id,COALESCE(u.full_name,u.name,'Agent') AS name,UPPER(u.role) AS role,tm.name AS team,
              (SELECT max(s.last_used_at) FROM auth_sessions s WHERE s."userId"::text=u.id::text AND s.revoked_at IS NULL AND s.expires_at>NOW()) AS "lastActive"
             FROM users u
             LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text
             LEFT JOIN operations_teams tm ON tm.id=ut.team_id
             WHERE u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(u.operations_suspended,false)=false
             ORDER BY u.email LIMIT 100`,
          )
          .then(result => result.rows),
        database
          .query(`SELECT DISTINCT category FROM support_tickets WHERE category IS NOT NULL ORDER BY 1 LIMIT 50`)
          .then(result => result.rows.map(row => row.category)),
      ]);
      const tickets = geo.active ? allTickets.filter(ticket => geo.matches(ticket.country)) : allTickets;
      tickets.forEach(ticket => delete ticket.country);
      const now = Date.now();
      const DAY = 24 * 3600 * 1000;
      const sla = {firstResponseMinutes: 30, resolutionHours: 24};
      const priorityOf = value =>
        ['HIGH', 'URGENT', 'PRIORITY', 'CRITICAL'].includes(value)
          ? 'High'
          : value === 'LOW'
          ? 'Low'
          : 'Medium';
      const rows = tickets.map(ticket => {
        const resolved = ['RESOLVED', 'CLOSED'].includes(ticket.status);
        const resolvedAt = ticket.resolvedAt || (resolved ? ticket.updatedAt : null);
        const ageMs = now - new Date(ticket.createdAt).getTime();
        const noResponseOverdue =
          !resolved && !ticket.firstResponseAt && ageMs / 60000 > sla.firstResponseMinutes;
        const resolutionOverdue = !resolved && ageMs / 3600000 > sla.resolutionHours;
        return {
          ...ticket,
          no: Number(ticket.no),
          priority: priorityOf(ticket.priority),
          resolved,
          resolvedAt,
          escalated: Boolean(ticket.escalatedAt) && !resolved,
          overdue: noResponseOverdue || resolutionOverdue,
          overdueReason: resolutionOverdue
            ? 'Past the resolution target'
            : noResponseOverdue
            ? 'No first response within target'
            : null,
          customer: ticket.email ? maskEmail(ticket.email) : 'Unknown customer',
          customerEmail: admin ? ticket.email : null,
        };
      });
      const openAt = (list, at) =>
        list.filter(
          ticket =>
            new Date(ticket.createdAt).getTime() <= at &&
            (!ticket.resolvedAt || new Date(ticket.resolvedAt).getTime() > at),
        );
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      const open = rows.filter(ticket => !ticket.resolved);
      const weekAgo = now - 7 * DAY;
      const openLastWeek = openAt(rows, weekAgo);
      const highOpen = open.filter(ticket => ticket.priority === 'High');
      const highLastWeek = openLastWeek.filter(ticket => ticket.priority === 'High');
      const minutes = (a, b) => (new Date(a).getTime() - new Date(b).getTime()) / 60000;
      const avg = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
      const responseMinutes = (from, to) =>
        rows
          .filter(ticket => ticket.firstResponseAt && new Date(ticket.createdAt).getTime() >= from && new Date(ticket.createdAt).getTime() < to)
          .map(ticket => minutes(ticket.firstResponseAt, ticket.createdAt));
      const respNow = avg(responseMinutes(weekAgo, now));
      const respPrev = avg(responseMinutes(weekAgo - 7 * DAY, weekAgo));
      const createdIn = (from, to) =>
        rows.filter(ticket => new Date(ticket.createdAt).getTime() >= from && new Date(ticket.createdAt).getTime() < to);
      const rate = list => (list.length ? (list.filter(ticket => ticket.resolved).length / list.length) * 100 : null);
      const rateNow = rate(createdIn(weekAgo, now));
      const ratePrev = rate(createdIn(weekAgo - 7 * DAY, weekAgo));
      // SLA monitor for the selected window.
      const windowFrom = now - slaRange * 3600000;
      const inWindow = createdIn(windowFrom, now);
      const responded = inWindow.filter(ticket => ticket.firstResponseAt);
      const firstOk = responded.filter(ticket => minutes(ticket.firstResponseAt, ticket.createdAt) <= sla.firstResponseMinutes);
      const resolvedInWindow = rows.filter(
        ticket => ticket.resolved && ticket.resolvedAt && new Date(ticket.resolvedAt).getTime() >= windowFrom,
      );
      const resolvedOk = resolvedInWindow.filter(
        ticket => (new Date(ticket.resolvedAt).getTime() - new Date(ticket.createdAt).getTime()) / 3600000 <= sla.resolutionHours,
      );
      const resolutionHoursAvg = avg(
        resolvedInWindow.map(ticket => (new Date(ticket.resolvedAt).getTime() - new Date(ticket.createdAt).getTime()) / 3600000),
      );
      const assigned = new Map();
      open.forEach(ticket => {
        if (ticket.assigneeId) assigned.set(ticket.assigneeId, (assigned.get(ticket.assigneeId) || 0) + 1);
      });
      const agents = agentRows.map(agent => {
        const idle = agent.lastActive ? now - new Date(agent.lastActive).getTime() : Infinity;
        return {
          id: agent.id,
          name: agent.name,
          role: agent.role,
          team: agent.team,
          status: idle <= 15 * 60000 ? 'Online' : idle <= 120 * 60000 ? 'Away' : 'Offline',
          openCases: assigned.get(agent.id) || 0,
        };
      });
      const strip = ({email, ...ticket}) => ticket;
      res.json({
        geo: {countryCode: geo.countryCode, regionCode: geo.regionCode},
        sla,
        slaRangeHours: slaRange,
        kpis: {
          open: open.length,
          openChange: change(open.length, openLastWeek.length),
          highPriority: highOpen.length,
          highChange: change(highOpen.length, highLastWeek.length),
          firstResponseMinutes: respNow,
          firstResponseChange: change(respNow ?? 0, respPrev ?? 0),
          resolutionRate: rateNow,
          resolutionChange: rateNow !== null && ratePrev !== null ? rateNow - ratePrev : null,
        },
        counts: {
          all: open.length,
          unassigned: open.filter(ticket => !ticket.assigneeId).length,
          escalated: rows.filter(ticket => ticket.escalated).length,
          resolved: rows.filter(ticket => ticket.resolved).length,
        },
        slaMonitor: {
          firstResponseAvgMinutes: avg(responded.map(ticket => minutes(ticket.firstResponseAt, ticket.createdAt))),
          firstWithin: firstOk.length,
          firstTotal: responded.length,
          resolutionAvgHours: resolutionHoursAvg,
          resolutionWithin: resolvedOk.length,
          resolutionTotal: resolvedInWindow.length,
          overdue: open.filter(ticket => ticket.overdue).length,
        },
        tickets: rows.slice(0, 500).map(strip),
        escalations: rows
          .filter(ticket => ticket.escalatedAt)
          .sort((a, b) => new Date(b.escalatedAt) - new Date(a.escalatedAt))
          .slice(0, 10)
          .map(strip),
        agents,
        categories: Array.from(new Set(['Account Access', 'Billing & Plans', 'Data Recovery', 'Files & Sharing', 'Integrations', 'Mobile Apps', 'Sync & Backup', 'Users & Teams', ...categoryRows])),
        accounts: admin
          ? (
              await database.query(
                `SELECT id::text AS id,email,COALESCE(full_name,name,'Customer') AS name FROM users WHERE account_deleted_at IS NULL ORDER BY email LIMIT 300`,
              )
            ).rows
          : [],
        admin,
      });
    }),
  );
  // ---- Staff customer queue ----
  const QUEUE_SLA_HOURS = {High: 4, Medium: 12, Low: 24};
  const queueStatus = ticket =>
    ['RESOLVED', 'CLOSED'].includes(ticket.status)
      ? ticket.status === 'CLOSED'
        ? 'Closed'
        : 'Resolved'
      : ticket.escalatedAt
      ? 'Escalated'
      : ticket.status === 'IN_PROGRESS'
      ? 'In Progress'
      : ticket.status === 'WAITING'
      ? 'Waiting'
      : 'Open';
  const maskId = id => (String(id).length > 8 ? `${String(id).slice(0, 4)}••••${String(id).slice(-4)}` : '••••');
  router.get(
    '/operations/queue',
    ...route(async (req, res) => {
      const q = req.query;
      const me = actor(req);
      const rows = (
        await database.query(
          `SELECT t.id,t.ticket_no AS "no",t.subject,t.category,UPPER(COALESCE(t.priority,'MEDIUM')) AS priority,UPPER(COALESCE(t.status,'OPEN')) AS status,
            t.assignee_id AS "assigneeId",COALESCE(a.full_name,a.name) AS "assigneeName",tm.name AS team,t.escalated_at AS "escalatedAt",
            t.created_at AS "createdAt",t.updated_at AS "updatedAt",t.resolved_at AS "resolvedAt",u.email
           FROM support_tickets t
           LEFT JOIN users u ON u.id::text=t.user_id
           LEFT JOIN users a ON a.id::text=t.assignee_id
           LEFT JOIN operations_user_teams ut ON ut.user_id=t.assignee_id
           LEFT JOIN operations_teams tm ON tm.id=ut.team_id
           WHERE t.created_at>NOW()-INTERVAL '60 days' OR UPPER(COALESCE(t.status,'OPEN')) NOT IN ('RESOLVED','CLOSED')
           ORDER BY t.updated_at DESC LIMIT 3000`,
        )
      ).rows;
      const now = Date.now();
      const HOUR = 3600000;
      const priorityOf = value => (['HIGH', 'URGENT', 'PRIORITY', 'CRITICAL'].includes(value) ? 'High' : value === 'LOW' ? 'Low' : 'Medium');
      const all = rows.map(ticket => {
        const status = queueStatus(ticket);
        const priority = priorityOf(ticket.priority);
        const resolved = status === 'Resolved' || status === 'Closed';
        const dueAt = new Date(ticket.createdAt).getTime() + QUEUE_SLA_HOURS[priority] * HOUR;
        // The clock is paused while waiting on the customer and stops once resolved.
        const paused = status === 'Waiting';
        const remainingHours = resolved || paused ? null : (dueAt - now) / HOUR;
        return {
          id: ticket.id,
          no: Number(ticket.no),
          subject: ticket.subject,
          category: ticket.category || 'General',
          priority,
          status,
          resolved,
          assigneeId: ticket.assigneeId,
          assigneeName: ticket.assigneeName,
          team: ticket.team,
          createdAt: ticket.createdAt,
          updatedAt: ticket.updatedAt,
          resolvedAt: ticket.resolvedAt,
          customer: ticket.email ? maskEmail(ticket.email) : 'Unknown customer',
          sla: {
            targetHours: QUEUE_SLA_HOURS[priority],
            remainingHours,
            paused,
            breached: remainingHours !== null && remainingHours < 0,
            atRisk: remainingHours !== null && remainingHours <= QUEUE_SLA_HOURS[priority] * 0.25,
          },
        };
      });
      const open = all.filter(ticket => !ticket.resolved);
      const dayAgo = now - 24 * HOUR;
      const openDayAgo = all.filter(
        ticket => new Date(ticket.createdAt).getTime() <= dayAgo && (!ticket.resolvedAt || new Date(ticket.resolvedAt).getTime() > dayAgo),
      ).length;
      const createdToday = open.filter(ticket => new Date(ticket.createdAt).getTime() > dayAgo);
      const counts = {
        all: open.length,
        unassigned: open.filter(ticket => !ticket.assigneeId).length,
        mine: open.filter(ticket => ticket.assigneeId === me).length,
        escalated: open.filter(ticket => ticket.status === 'Escalated').length,
        waiting: open.filter(ticket => ticket.status === 'Waiting').length,
      };
      const kpis = {
        open: open.length,
        openDayAgo,
        newToday: createdToday.length,
        unassigned: counts.unassigned,
        unassignedNewToday: createdToday.filter(ticket => !ticket.assigneeId).length,
        highPriority: open.filter(ticket => ticket.priority === 'High').length,
        highNewToday: createdToday.filter(ticket => ticket.priority === 'High').length,
        slaAtRisk: open.filter(ticket => ticket.sla.atRisk).length,
        slaBreached: open.filter(ticket => ticket.sla.breached).length,
      };
      const tab = ['unassigned', 'mine', 'escalated', 'waiting'].includes(q.tab) ? q.tab : 'all';
      const wantsResolved = ['Resolved', 'Closed'].includes(q.status);
      let list = wantsResolved ? all.filter(ticket => ticket.resolved) : open;
      if (tab === 'unassigned') list = list.filter(ticket => !ticket.assigneeId);
      if (tab === 'mine') list = list.filter(ticket => ticket.assigneeId === me);
      if (tab === 'escalated') list = list.filter(ticket => ticket.status === 'Escalated');
      if (tab === 'waiting') list = list.filter(ticket => ticket.status === 'Waiting');
      if (q.priority) list = list.filter(ticket => ticket.priority === q.priority);
      if (q.category) list = list.filter(ticket => ticket.category === q.category);
      if (q.status) list = list.filter(ticket => ticket.status === q.status);
      if (q.team) list = list.filter(ticket => ticket.team === q.team);
      const needle = String(q.q || '').trim().toLowerCase().slice(0, 80);
      if (needle)
        list = list.filter(ticket => `isc-${1000 + ticket.no} ${ticket.subject} ${ticket.customer} ${ticket.category}`.toLowerCase().includes(needle));
      const rank = {High: 0, Medium: 1, Low: 2};
      const by = {
        // Most urgent first: breached or nearly breached SLA, then severity. Paused and finished cases last.
        sla: (a, b) =>
          (a.sla.remainingHours ?? 1e9) - (b.sla.remainingHours ?? 1e9) ||
          rank[a.priority] - rank[b.priority] ||
          new Date(b.updatedAt) - new Date(a.updatedAt),
        updated: (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt),
        priority: (a, b) => rank[a.priority] - rank[b.priority] || new Date(b.updatedAt) - new Date(a.updatedAt),
      };
      list.sort(by[q.sort] || by.sla);
      const pageSize = Math.min(Math.max(parseInt(q.pageSize, 10) || 10, 5), 50);
      const pages = Math.max(1, Math.ceil(list.length / pageSize));
      const page = Math.min(Math.max(parseInt(q.page, 10) || 1, 1), pages);
      const [agents, teams, categories] = await Promise.all([
        database
          .query(
            `SELECT u.id::text AS id,COALESCE(u.full_name,u.name,'Agent') AS name FROM users u
             WHERE u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(u.operations_suspended,false)=false ORDER BY 2 LIMIT 100`,
          )
          .then(result => result.rows),
        database.query(`SELECT name FROM operations_teams ORDER BY name LIMIT 50`).then(result => result.rows.map(row => row.name)),
        database.query(`SELECT DISTINCT category FROM support_tickets WHERE category IS NOT NULL ORDER BY 1 LIMIT 50`).then(result => result.rows.map(row => row.category)),
      ]);
      res.json({
        me,
        kpis,
        counts,
        total: list.length,
        page,
        pages,
        pageSize,
        tickets: list.slice((page - 1) * pageSize, page * pageSize),
        agents,
        teams,
        categories: Array.from(
          new Set(['Account Access', 'Account Security', 'Billing & Payments', 'Data Recovery', 'Sharing & Permissions', 'Storage & Billing', 'Sync & Desktop App', ...categories]),
        ),
        slaTargets: QUEUE_SLA_HOURS,
      });
    }),
  );
  router.get(
    '/operations/queue/customers',
    ...route(async (req, res) => {
      const term = String(req.query.q || '').trim().toLowerCase();
      if (term.length < 3) return res.json({customers: []});
      const rows = (
        await database.query(`SELECT id::text AS id,email FROM users WHERE account_deleted_at IS NULL AND LOWER(email) LIKE $1 ORDER BY email LIMIT 8`, [
          `${term.replace(/[%_\\]/g, '')}%`,
        ])
      ).rows;
      res.json({customers: rows.map(row => ({id: row.id, email: maskEmail(row.email), reference: maskId(row.id)}))});
    }),
  );
  router.get(
    '/operations/queue/:id',
    ...route(async (req, res) => {
      const ticket = (
        await database.query(
          `SELECT t.id,t.ticket_no AS "no",t.subject,t.message,t.category,t.user_id AS "userId",t.escalation_reason AS "escalationReason",t.created_at AS "createdAt",
            t.updated_at AS "updatedAt",u.email,COALESCE(u.plan_id,'free') AS plan
           FROM support_tickets t LEFT JOIN users u ON u.id::text=t.user_id WHERE t.id=$1`,
          [req.params.id],
        )
      ).rows[0];
      if (!ticket) throw fail('Case not found.', 404);
      const replies = (
        await database.query(
          `SELECT id,author_name AS "authorName",body,internal,created_at AS "createdAt" FROM operations_ticket_replies WHERE ticket_id=$1 ORDER BY created_at`,
          [req.params.id],
        )
      ).rows;
      res.json({
        id: ticket.id,
        no: Number(ticket.no),
        subject: ticket.subject,
        message: ticket.message,
        category: ticket.category,
        escalationReason: ticket.escalationReason,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        customer: {
          email: ticket.email ? maskEmail(ticket.email) : 'Unknown customer',
          reference: ticket.userId ? maskId(ticket.userId) : '—',
          accountType: `${String(ticket.plan).charAt(0).toUpperCase()}${String(ticket.plan).slice(1)}`,
        },
        replies,
      });
    }),
  );
  // ---- Staff user lookup ----
  // Searching shows only masked matches. Account details need a recorded identity verification, which lasts 15 minutes.
  const LOOKUP_METHODS = {
    email_code: 'Customer confirmed a code sent to the account email',
    in_app: 'Customer confirmed details while signed in to the app',
    case_process: 'Verified through the approved support process',
  };
  const LOOKUP_MINUTES = 15;
  const initialsName = name =>
    String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => `${part[0].toUpperCase()}.`)
      .join(' ') || 'Customer';
  const maskIp = ip => {
    const value = String(ip || '').replace(/^::ffff:/, '');
    if (!value || value === '::1' || value === '127.0.0.1') return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) return value.split('.').slice(0, 2).join('.') + '.•.•';
    return value ? `${value.split(':').slice(0, 2).join(':')}:•••` : null;
  };
  const describeAgent = ua => {
    const text = String(ua || '');
    const platform = /iPhone|iPad|iOS/i.test(text)
      ? 'iOS'
      : /Android/i.test(text)
      ? 'Android'
      : /Windows/i.test(text)
      ? 'Windows'
      : /Mac OS X|Macintosh/i.test(text)
      ? 'macOS'
      : /Linux/i.test(text)
      ? 'Linux'
      : 'Unknown';
    const app = /Edg\//i.test(text) ? 'Edge' : /Firefox/i.test(text) ? 'Firefox' : /Chrome/i.test(text) ? 'Chrome' : /Safari/i.test(text) ? 'Safari' : /okhttp|Expo|iSaveCloud/i.test(text) ? 'iSaveCloud app' : 'Unknown app';
    return {app, platform};
  };
  const optionalRows = async (text, params = []) => {
    try {
      return (await database.query(text, params)).rows;
    } catch (error) {
      if (['42P01', '42703'].includes(error.code)) return [];
      throw error;
    }
  };
  router.get(
    '/operations/lookup',
    ...route(async (req, res) => {
      const term = String(req.query.q || '').trim().slice(0, 120);
      if (term.length < 3) return res.json({matches: [], hint: 'Enter at least 3 characters.'});
      const lowered = term.toLowerCase();
      const ticket = lowered.match(/^(?:isc|tck)?[-#\s]*(\d{4,})$/);
      const select = `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,'Customer') AS name,COALESCE(u.plan_id,'free') AS plan FROM users u WHERE u.account_deleted_at IS NULL AND `;
      let rows = [];
      if (ticket) {
        rows = (
          await database.query(`${select} u.id::text=(SELECT user_id FROM support_tickets WHERE ticket_no=$1) LIMIT 1`, [Number(ticket[1]) - 1000]).catch(() => ({rows: []}))
        ).rows;
      }
      if (!rows.length) {
        rows = (
          await database.query(`${select} (lower(u.id::text)=$1 OR lower(u.email) LIKE $2) ORDER BY u.email LIMIT 8`, [lowered, `${lowered.replace(/[%_\\]/g, '')}%`])
        ).rows;
      }
      res.json({
        matches: rows.map(row => ({id: row.id, name: initialsName(row.name), email: maskEmail(row.email), reference: maskId(row.id), plan: String(row.plan)})),
      });
    }),
  );
  router.post(
    '/operations/lookup/verify',
    ...route(async (req, res) => {
      const body = req.body || {};
      if (!Object.prototype.hasOwnProperty.call(LOOKUP_METHODS, body.method)) throw fail('Choose how the identity was verified.');
      if (body.confirmed !== true) throw fail('Confirm that you verified the customer’s identity.');
      const reference = body.reference ? text(body.reference, 80, 'reference') : null;
      const grant = await transaction(async db => {
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lookup-grants:${actor(req)}`]);
        const customer = (await db.query(`SELECT id::text AS id, COALESCE(role,'USER') AS role FROM users WHERE id::text=$1 AND account_deleted_at IS NULL`, [String(body.userId || '')])).rows[0];
        if (!customer) throw fail('Account not found.', 404);
        // Customer-data grants are for ordinary customer accounts, never for staff/administrator accounts.
        if (String(customer.role).toUpperCase() !== 'USER') throw fail('Identity verification is only available for customer accounts.', 403);
        const recent = (await db.query(`SELECT COUNT(*)::int AS count FROM operations_lookup_grants WHERE staff_id=$1 AND created_at > NOW() - INTERVAL '1 hour'`, [actor(req)])).rows[0];
        if (Number(recent.count) >= LOOKUP_GRANTS_PER_HOUR) throw fail('Too many identity verifications this hour. Try again later.', 429);
        const id = crypto.randomUUID();
        const row = (
          await db.query(
            `INSERT INTO operations_lookup_grants(id,staff_id,user_id,method,reference,expires_at) VALUES($1,$2,$3,$4,$5,NOW()+make_interval(mins => $6::int)) RETURNING expires_at`,
            [id, actor(req), customer.id, body.method, reference, LOOKUP_MINUTES],
          )
        ).rows[0];
        await audit(db, req, 'Customer identity verified', customer.id, {method: LOOKUP_METHODS[body.method], reference});
        return {grant: id, expiresAt: row.expires_at};
      });
      res.status(201).json(grant);
    }),
  );
  router.get(
    '/operations/lookup/:id',
    ...route(async (req, res) => {
      const grant = (
        await database.query(
          `SELECT id,method,reference,expires_at AS "expiresAt" FROM operations_lookup_grants WHERE id=$1 AND staff_id=$2 AND user_id=$3 AND expires_at>NOW()`,
          [String(req.query.grant || ''), actor(req), req.params.id],
        )
      ).rows[0];
      if (!grant) return res.status(403).json({error: 'Verify the customer’s identity to view account details.', verificationRequired: true});
      const user = (
        await database.query(
          `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,'Customer') AS name,COALESCE(u.plan_id,'free') AS plan,COALESCE(p.name,u.plan_id,'Free') AS "planName",
            COALESCE(u.operations_suspended,false) AS suspended,COALESCE((to_jsonb(u)->>'email_verified')::boolean,false) AS verified,
            COALESCE(to_jsonb(u)->>'created_at',to_jsonb(u)->>'createdAt') AS "createdAt",
            COALESCE(u.storage_limit_gb,p.storage_gb,3)::float AS "quotaGb"
           FROM users u LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free') WHERE u.id::text=$1 AND u.account_deleted_at IS NULL`,
          [req.params.id],
        )
      ).rows[0];
      if (!user) throw fail('Account not found.', 404);
      const uid = user.id;
      const [mfa, sessions, liveCount, files, devices, tickets, fileEvents, deviceEvents] = await Promise.all([
        optionalRows(`SELECT enabled FROM user_mfa_settings WHERE user_id::text=$1`, [uid]),
        optionalRows(
          `SELECT id,created_at AS "createdAt",last_used_at AS "lastUsedAt",revoked_at AS "revokedAt",expires_at AS "expiresAt",user_agent AS "userAgent",ip_address AS ip
           FROM auth_sessions WHERE "userId"::text=$1 ORDER BY COALESCE(last_used_at,created_at) DESC LIMIT 50`,
          [uid],
        ),
        optionalRows(`SELECT count(*)::int AS n FROM auth_sessions WHERE "userId"::text=$1 AND revoked_at IS NULL AND expires_at>NOW()`, [uid]),
        optionalRows(
          `SELECT CASE WHEN "mimeType" ILIKE 'image/%' THEN 'Photos' WHEN "mimeType" ILIKE 'video/%' THEN 'Videos'
              WHEN "mimeType" ILIKE 'application/%' OR "mimeType" ILIKE 'text/%' THEN 'Documents' ELSE 'Other' END AS category,sum("sizeBytes")::float AS bytes
           FROM "SecureFile" WHERE "userId"::text=$1 AND status IN ('ACTIVE','QUARANTINED') GROUP BY 1`,
          [uid],
        ),
        optionalRows(
          `SELECT d.id,d.name,d.platform,d.os_family AS "osFamily",d.os_version AS "osVersion",d.status,COALESCE(d."lastSeenAt",d.last_heartbeat_at,d."createdAt") AS "lastActive",loc.city,loc.country
           FROM devices d LEFT JOIN LATERAL (SELECT city,country FROM device_locations l WHERE l."deviceId"=d.id ORDER BY l."recordedAt" DESC LIMIT 1) loc ON true
           WHERE d."userId"::text=$1 ORDER BY COALESCE(d."lastSeenAt",d.last_heartbeat_at,d."createdAt") DESC LIMIT 10`,
          [uid],
        ),
        optionalRows(
          `SELECT id,ticket_no AS "no",subject,UPPER(COALESCE(status,'OPEN')) AS status,escalated_at AS "escalatedAt",updated_at AS "updatedAt" FROM support_tickets WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 5`,
          [uid],
        ),
        optionalRows(
          `SELECT l.action,l."createdAt" AS time,f."sizeBytes",f."mimeType" FROM "FileActivityLog" l LEFT JOIN "SecureFile" f ON f.id=l."fileId" WHERE l."userId"::text=$1 ORDER BY l."createdAt" DESC LIMIT 8`,
          [uid],
        ),
        optionalRows(
          `SELECT a.action,a."createdAt" AS time,d.name AS device FROM device_audit_logs a LEFT JOIN devices d ON d.id=a."deviceId" WHERE a."userId"::text=$1 AND a.action NOT ILIKE '%HEARTBEAT%' ORDER BY a."createdAt" DESC LIMIT 8`,
          [uid],
        ),
      ]);
      const now = Date.now();
      const used = files.reduce((sum, row) => sum + Number(row.bytes || 0), 0);
      const mb = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
      const readable = value => String(value || '').toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
      const activity = [
        ...sessions.slice(0, 8).map(row => {
          const agent = describeAgent(row.userAgent);
          const known = agent.app !== 'Unknown app' || agent.platform !== 'Unknown';
          return {time: row.createdAt, activity: 'Sign in', details: known ? `${agent.app} on ${agent.platform}` : 'Device not recorded', location: maskIp(row.ip)};
        }),
        ...fileEvents.map(row => ({
          time: row.time,
          activity: readable(row.action),
          details: row.sizeBytes ? `1 file (${mb(Number(row.sizeBytes))})` : 'File activity',
          location: null,
        })),
        ...deviceEvents.map(row => ({time: row.time, activity: readable(row.action), details: row.device || 'Device', location: null})),
      ]
        .sort((a, b) => new Date(b.time) - new Date(a.time))
        .slice(0, 8);
      await database.query(`INSERT INTO operations_audit(id,actor_id,actor_name,action,target,detail) VALUES($1,$2,$3,'Account details viewed',$4,$5)`, [
        crypto.randomUUID(),
        actor(req),
        req.user.full_name || req.user.name || 'Operator',
        uid,
        JSON.stringify({grant: grant.id}),
      ]);
      res.json({
        verified: {method: LOOKUP_METHODS[grant.method], reference: grant.reference, expiresAt: grant.expiresAt},
        account: {
          id: uid,
          name: initialsName(user.name),
          email: maskEmail(user.email),
          plan: user.planName,
          status: user.suspended ? 'Suspended' : 'Active',
          emailVerified: user.verified,
          mfa: Boolean(mfa[0]?.enabled),
          createdAt: user.createdAt,
          lastSignIn: sessions[0]?.createdAt ?? null,
        },
        storage: {
          usedBytes: used,
          quotaBytes: user.quotaGb * 1e9,
          categories: ['Photos', 'Videos', 'Documents', 'Other'].map(name => ({name, bytes: Number(files.find(row => row.category === name)?.bytes || 0)})),
        },
        sessions: {active: liveCount[0]?.n ?? 0},
        devices: devices.map(row => {
          const seen = row.lastActive ? now - new Date(row.lastActive).getTime() : Infinity;
          return {
            id: row.id,
            name: row.name || 'Device',
            platform: [row.osFamily || row.platform, row.osVersion].filter(Boolean).join(' ') || 'Unknown',
            location: [row.city, row.country].filter(Boolean).join(', ') || null,
            lastActive: row.lastActive,
            status: row.status === 'REVOKED' || row.status === 'LOST' ? readable(row.status) : seen <= 7 * 24 * 3600000 ? 'Active' : 'Inactive',
          };
        }),
        cases: tickets.map(row => ({
          id: row.id,
          no: Number(row.no),
          subject: row.subject,
          status: ['RESOLVED', 'CLOSED'].includes(row.status) ? 'Resolved' : row.escalatedAt ? 'Escalated' : row.status === 'IN_PROGRESS' ? 'In Progress' : row.status === 'WAITING' ? 'Waiting' : 'Open',
          updatedAt: row.updatedAt,
        })),
        activity,
        categories: ['Account Access', 'Account Security', 'Billing & Payments', 'Data Recovery', 'Sharing & Permissions', 'Storage & Billing', 'Sync & Desktop App'],
      });
    }),
  );
  // ---- Staff storage assistance ----
  const QUOTA_LIMITS_GB = [10, 20, 50, 100, 250, 500, 1000, 2000, 5000];
  const QUOTA_REASONS = ['Near or at quota', 'Business or work need', 'Large backup or migration', 'Plan limit does not fit usage', 'Other'];
  const STORAGE_CASE = `(t.category IN ('Storage & Billing','Sync & Desktop App') OR t.subject ~* '(quota|storage|upload|sync|backup|space)')`;
  const fileCategory = `CASE WHEN status='QUARANTINED' THEN 'other' WHEN shared THEN 'shared' WHEN folder ILIKE '%backup%' THEN 'backups' ELSE 'user' END`;
  router.get(
    '/operations/storage-assist',
    ...route(async (req, res) => {
      const rows = await optionalRows(
        `SELECT t.id,t.ticket_no AS "no",t.subject,t.category,t.user_id AS "userId",UPPER(COALESCE(t.status,'OPEN')) AS status,t.escalated_at AS "escalatedAt",
          t.created_at AS "createdAt",t.updated_at AS "updatedAt",COALESCE(a.full_name,a.name) AS "assigneeName",COALESCE(p.name,u.plan_id,'Free') AS "planName",
          COALESCE(u.storage_limit_gb,p.storage_gb,3)::float AS "quotaGb",COALESCE(f.bytes,0)::float AS "usedBytes"
         FROM support_tickets t
         LEFT JOIN users u ON u.id::text=t.user_id
         LEFT JOIN users a ON a.id::text=t.assignee_id
         LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free')
         LEFT JOIN LATERAL (SELECT sum("sizeBytes") AS bytes FROM "SecureFile" s WHERE s."userId"::text=t.user_id AND s.status IN ('ACTIVE','QUARANTINED')) f ON true
         WHERE ${STORAGE_CASE} AND (t.created_at>NOW()-INTERVAL '60 days' OR UPPER(COALESCE(t.status,'OPEN')) NOT IN ('RESOLVED','CLOSED'))
         ORDER BY t.updated_at DESC LIMIT 200`,
      );
      const pending = await optionalRows(
        `SELECT id,owner_id AS "ownerId",owner_name AS "requestedBy",status,payload,created_at AS "createdAt",reviewed_at AS "reviewedAt"
         FROM operations_records WHERE kind='review' AND payload->>'action'='quota' ORDER BY created_at DESC LIMIT 20`,
      );
      const near = await optionalRows(
        `SELECT count(*)::int AS n FROM users u LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free')
         LEFT JOIN (SELECT "userId"::text AS uid,sum("sizeBytes") AS bytes FROM "SecureFile" WHERE status IN ('ACTIVE','QUARANTINED') GROUP BY 1) f ON f.uid=u.id::text
         WHERE u.account_deleted_at IS NULL AND COALESCE(f.bytes,0) >= 0.8*COALESCE(u.storage_limit_gb,p.storage_gb,3)*1000000000`,
      );
      const awaitingUsers = new Set(pending.filter(item => item.status === 'PENDING').map(item => item.payload.userId));
      const now = Date.now();
      const cases = rows.map(row => {
        const resolved = ['RESOLVED', 'CLOSED'].includes(row.status);
        const quotaBytes = row.quotaGb * 1e9;
        const status = resolved
          ? row.status === 'CLOSED'
            ? 'Closed'
            : 'Resolved'
          : awaitingUsers.has(row.userId)
          ? 'Awaiting Approval'
          : row.escalatedAt
          ? 'Escalated'
          : row.status === 'IN_PROGRESS'
          ? 'In Progress'
          : row.status === 'WAITING'
          ? 'Waiting'
          : 'Open';
        return {
          id: row.id,
          no: Number(row.no),
          customer: row.userId ? maskId(row.userId) : '—',
          customerRef: row.userId,
          plan: row.planName,
          usedBytes: row.usedBytes,
          quotaBytes,
          percent: quotaBytes ? (row.usedBytes / quotaBytes) * 100 : 0,
          issue: row.subject,
          category: row.category,
          status,
          resolved,
          assignee: row.assigneeName,
          updatedAt: row.updatedAt,
          syncIssue: !resolved && /sync/i.test(`${row.category} ${row.subject}`) && now - new Date(row.updatedAt).getTime() <= 24 * 3600000,
        };
      });
      res.json({
        kpis: {
          storageCases: cases.filter(item => !item.resolved).length,
          nearQuota: near[0]?.n ?? 0,
          syncIssues: cases.filter(item => item.syncIssue).length,
          awaiting: pending.filter(item => item.status === 'PENDING').length,
        },
        cases,
        quotaRequests: pending.map(item => ({
          id: item.id,
          customer: maskId(item.payload.userId),
          quotaGb: item.payload.quotaGb,
          reason: item.payload.reason || null,
          requestedBy: item.requestedBy,
          ownerId: item.ownerId,
          status: item.status,
          createdAt: item.createdAt,
          reviewedAt: item.reviewedAt,
        })),
        me: actor(req),
        admin: isAdmin(req),
        options: {limitsGb: QUOTA_LIMITS_GB, reasons: QUOTA_REASONS},
      });
    }),
  );
  router.get(
    '/operations/storage-assist/:userId',
    ...route(async (req, res) => {
      const grant = (
        await database.query(`SELECT id FROM operations_lookup_grants WHERE id=$1 AND staff_id=$2 AND user_id=$3 AND expires_at>NOW()`, [
          String(req.query.grant || ''),
          actor(req),
          req.params.userId,
        ])
      ).rows[0];
      if (!grant) return res.status(403).json({error: 'Verify the customer’s identity to view their storage.', verificationRequired: true});
      const user = (
        await database.query(
          `SELECT u.id::text AS id,u.email,COALESCE(p.name,u.plan_id,'Free') AS plan,COALESCE(to_jsonb(u)->>'created_at',to_jsonb(u)->>'createdAt') AS "createdAt",
            COALESCE(u.storage_limit_gb,p.storage_gb,3)::float AS "quotaGb"
           FROM users u LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free') WHERE u.id::text=$1 AND u.account_deleted_at IS NULL`,
          [req.params.userId],
        )
      ).rows[0];
      if (!user) throw fail('Account not found.', 404);
      const [byCategory, base, daily, requests] = await Promise.all([
        optionalRows(`SELECT ${fileCategory} AS category,sum("sizeBytes")::float AS bytes FROM "SecureFile" WHERE "userId"::text=$1 AND status IN ('ACTIVE','QUARANTINED') GROUP BY 1`, [user.id]),
        optionalRows(`SELECT COALESCE(sum("sizeBytes"),0)::float AS bytes FROM "SecureFile" WHERE "userId"::text=$1 AND status IN ('ACTIVE','QUARANTINED') AND "createdAt"<NOW()-INTERVAL '30 days'`, [user.id]),
        optionalRows(
          `SELECT date_trunc('day',"createdAt")::date::text AS day,sum("sizeBytes")::float AS bytes FROM "SecureFile" WHERE "userId"::text=$1 AND status IN ('ACTIVE','QUARANTINED') AND "createdAt">=NOW()-INTERVAL '30 days' GROUP BY 1`,
          [user.id],
        ),
        optionalRows(
          `SELECT id,status,payload,created_at AS "createdAt" FROM operations_records WHERE kind='review' AND payload->>'action'='quota' AND payload->>'userId'=$1 ORDER BY created_at DESC LIMIT 5`,
          [user.id],
        ),
      ]);
      const total = byCategory.reduce((sum, row) => sum + Number(row.bytes || 0), 0);
      const names = {user: 'Files (Personal)', shared: 'Shared with Others', backups: 'Backups (Devices)', other: 'Other / System'};
      const perDay = new Map(daily.map(row => [row.day, Number(row.bytes)]));
      let running = Number(base[0]?.bytes || 0);
      const trend = [];
      for (let offset = 29; offset >= 0; offset -= 1) {
        const date = new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
        running += perDay.get(date) || 0;
        trend.push({day: date, bytes: running});
      }
      res.json({
        account: {id: user.id, email: maskEmail(user.email), reference: maskId(user.id), plan: String(user.plan), customerSince: user.createdAt},
        usage: {
          usedBytes: total,
          quotaBytes: user.quotaGb * 1e9,
          categories: Object.entries(names).map(([key, name]) => ({name, bytes: Number(byCategory.find(row => row.category === key)?.bytes || 0)})),
        },
        trend,
        requests: requests.map(item => ({id: item.id, status: item.status, quotaGb: item.payload.quotaGb, createdAt: item.createdAt})),
      });
    }),
  );
  router.post(
    '/operations/quota-requests',
    ...route(async (req, res) => {
      const body = req.body || {};
      if (body.customerConfirmed !== true) throw fail('The customer must confirm the request before it is submitted.');
      const quotaGb = Number(body.quotaGb);
      if (!QUOTA_LIMITS_GB.includes(quotaGb)) throw fail('Choose a storage limit from the list.');
      if (!QUOTA_REASONS.includes(body.reason)) throw fail('Choose a reason for the request.');
      const details = body.details ? text(body.details, 1000, 'details') : '';
      const id = await transaction(async db => {
        const grant = (
          await db.query(`SELECT id FROM operations_lookup_grants WHERE id=$1 AND staff_id=$2 AND user_id=$3 AND expires_at>NOW()`, [
            String(body.grant || ''),
            actor(req),
            String(body.userId || ''),
          ])
        ).rows[0];
        if (!grant) throw fail('Verify the customer’s identity before requesting a quota change.', 403);
        const user = (
          await db.query(
            `SELECT u.id::text AS id,UPPER(COALESCE(u.role,'USER')) AS role,COALESCE(u.storage_limit_gb,p.storage_gb,3)::float AS "quotaGb"
             FROM users u LEFT JOIN plans p ON p.id=COALESCE(u.plan_id,'free') WHERE u.id::text=$1 AND u.account_deleted_at IS NULL`,
            [String(body.userId || '')],
          )
        ).rows[0];
        if (!user) throw fail('Account not found.', 404);
        if (user.role !== 'USER') throw fail('Customer assistance cannot change privileged accounts.', 403);
        if (quotaGb <= user.quotaGb) throw fail(`Choose a limit above the current ${user.quotaGb} GB.`);
        const open = await db.query(
          `SELECT 1 FROM operations_records WHERE kind='review' AND status='PENDING' AND payload->>'action'='quota' AND payload->>'userId'=$1`,
          [user.id],
        );
        if (open.rows.length) throw fail('A quota request for this customer is already awaiting approval.', 409);
        const recordId = crypto.randomUUID();
        // Stored as a standard quota review so the existing administrator approval applies the change.
        await db.query(`INSERT INTO operations_records(id,kind,owner_id,owner_name,payload,status) VALUES($1,'review',$2,$3,$4,'PENDING')`, [
          recordId,
          actor(req),
          req.user.full_name || req.user.name || 'Operator',
          JSON.stringify({
            action: 'quota',
            userId: user.id,
            quotaGb,
            reason: body.reason,
            details,
            customerConfirmed: true,
            note: `${body.reason}${details ? `: ${details}` : ''}`,
            previousQuotaGb: user.quotaGb,
          }),
        ]);
        await audit(db, req, 'Quota increase requested', recordId, {userId: user.id, from: user.quotaGb, to: quotaGb, reason: body.reason});
        return recordId;
      });
      res.status(201).json({id, status: 'PENDING'});
    }),
  );
  // ---- Staff incident monitor ----
  const INCIDENT_SERVICES = ['API', 'Uploads', 'Sync', 'Sharing', 'Billing'];
  const INCIDENT_REGIONS = ['US East', 'US West', 'Europe', 'West Africa', 'Asia Pacific', 'Global'];
  const INCIDENT_SEVERITIES = ['Critical', 'Major', 'Minor'];
  const INCIDENT_STATUSES = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING'];
  const incidentRow = row => ({
    id: row.id,
    code: row.code,
    title: row.title,
    severity: row.severity,
    service: row.service,
    region: row.region,
    status: row.status,
    customerUpdate: row.customer_update,
    escalationChannel: row.escalation_channel,
    ownerId: row.owner_id,
    owner: row.owner_name,
    affectedCustomers: row.affected_customers,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  });
  router.get(
    '/operations/incident-overview',
    ...route(async (req, res) => {
      const rangeHours = req.query.range === '7d' ? 168 : 24;
      const rows = (await database.query(`SELECT * FROM operations_incidents WHERE created_at>NOW()-INTERVAL '30 days' OR resolved_at IS NULL ORDER BY created_at DESC LIMIT 200`)).rows.map(incidentRow);
      const owners = (
        await database.query(
          `SELECT id::text AS id,COALESCE(full_name,name,'Agent') AS name FROM users WHERE account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(operations_suspended,false)=false ORDER BY 2 LIMIT 100`,
        )
      ).rows;
      const started = Date.now();
      let databaseOk = true;
      try {
        await database.query('SELECT 1');
      } catch {
        databaseOk = false;
      }
      const now = Date.now();
      const active = rows.filter(item => item.status !== 'RESOLVED');
      const monthMs = 30 * 24 * 3600000;
      const services = INCIDENT_SERVICES.map(name => {
        const current = active.filter(item => item.service === name);
        const worst = current.some(item => item.severity === 'Critical') ? 'Outage' : current.length ? 'Degraded' : 'Operational';
        // Availability counts time under a Critical incident as down and under a Major incident as half down.
        let down = 0;
        rows
          .filter(item => item.service === name && item.severity !== 'Minor')
          .forEach(item => {
            const from = Math.max(new Date(item.createdAt).getTime(), now - monthMs);
            const to = item.resolvedAt ? new Date(item.resolvedAt).getTime() : now;
            down += Math.max(0, to - from) * (item.severity === 'Critical' ? 1 : 0.5);
          });
        const status = name === 'API' && !databaseOk ? 'Outage' : worst;
        return {name, status, uptime: Math.max(0, 100 - (down / monthMs) * 100), incidents: current.length};
      });
      const step = rangeHours === 168 ? 6 : 1;
      const timeline = [];
      for (let hoursAgo = rangeHours; hoursAgo >= 0; hoursAgo -= step) {
        const at = now - hoursAgo * 3600000;
        const open = rows.filter(item => new Date(item.createdAt).getTime() <= at && (!item.resolvedAt || new Date(item.resolvedAt).getTime() > at));
        timeline.push({at: new Date(at).toISOString(), incidents: open.length, customers: open.reduce((sum, item) => sum + item.affectedCustomers, 0)});
      }
      const regionMap = new Map();
      active.forEach(item => regionMap.set(item.region || 'Unspecified', (regionMap.get(item.region || 'Unspecified') || 0) + item.affectedCustomers));
      const critical = active.filter(item => item.severity === 'Critical').length;
      const major = active.filter(item => item.severity === 'Major').length;
      const minor = active.filter(item => item.severity === 'Minor').length;
      res.json({
        now: new Date(now).toISOString(),
        banner: critical ? 'outage' : active.length ? (services.some(item => item.status !== 'Operational') ? 'degraded' : 'operational') : 'operational',
        ongoing: active.length,
        databaseMs: Date.now() - started,
        kpis: {
          active: active.length,
          critical,
          major,
          minor,
          customersImpacted: active.reduce((sum, item) => sum + item.affectedCustomers, 0),
          regions: regionMap.size,
          degraded: services.filter(item => item.status !== 'Operational').length,
          updatesPending: active.filter(item => item.customerUpdate !== 'COMPLETED').length,
        },
        services,
        timeline,
        regions: Array.from(regionMap, ([name, customers]) => ({name, customers})).sort((a, b) => b.customers - a.customers),
        incidents: rows.slice(0, 50),
        owners,
        options: {services: INCIDENT_SERVICES, regions: INCIDENT_REGIONS, severities: INCIDENT_SEVERITIES, statuses: INCIDENT_STATUSES},
        me: actor(req),
      });
    }),
  );
  router.get(
    '/operations/incidents/:id',
    ...route(async (req, res) => {
      const row = (await database.query(`SELECT * FROM operations_incidents WHERE id=$1`, [req.params.id])).rows[0];
      if (!row) throw fail('Incident not found.', 404);
      const updates = (
        await database.query(
          `SELECT id,author_name AS "authorName",body,customer_facing AS "customerFacing",status_to AS "statusTo",created_at AS "createdAt" FROM operations_incident_updates WHERE incident_id=$1 ORDER BY created_at DESC LIMIT 50`,
          [req.params.id],
        )
      ).rows;
      res.json({...incidentRow(row), updates});
    }),
  );
  router.post(
    '/operations/incidents',
    ...route(async (req, res) => {
      const body = req.body || {};
      const title = text(body.title, 120, 'incident title');
      if (!INCIDENT_SEVERITIES.includes(body.severity)) throw fail('Choose a severity.');
      if (!INCIDENT_SERVICES.includes(body.service)) throw fail('Choose the affected service.');
      const region = body.region ? String(body.region) : null;
      if (region && !INCIDENT_REGIONS.includes(region)) throw fail('Choose a region from the list.');
      const affected = body.affectedCustomers === undefined || body.affectedCustomers === '' ? 0 : Number(body.affectedCustomers);
      if (!Number.isInteger(affected) || affected < 0 || affected > 10000000) throw fail('Enter the number of affected customers as a whole number.');
      const channel = body.escalationChannel ? text(body.escalationChannel, 60, 'escalation channel') : null;
      const created = await transaction(async db => {
        let ownerName = null;
        const ownerId = body.ownerId ? String(body.ownerId) : actor(req);
        const owner = (
          await db.query(
            `SELECT id::text AS id,COALESCE(full_name,name,'Agent') AS name FROM users WHERE id::text=$1 AND account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN')`,
            [ownerId],
          )
        ).rows[0];
        if (!owner) throw fail('Choose a staff member as the owner.');
        ownerName = owner.name;
        const seq = (await db.query(`SELECT nextval('operations_incident_seq') AS n`)).rows[0].n;
        const stamp = new Date().toISOString();
        const code = `INC-${stamp.slice(0, 4)}-${stamp.slice(5, 7)}${stamp.slice(8, 10)}-${String(seq).padStart(3, '0')}`;
        const id = crypto.randomUUID();
        await db.query(
          `INSERT INTO operations_incidents(id,code,title,severity,service,region,escalation_channel,owner_id,owner_name,affected_customers,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, code, title, body.severity, body.service, region, channel, owner.id, ownerName, affected, actor(req)],
        );
        if (body.note) {
          await db.query(`INSERT INTO operations_incident_updates(id,incident_id,author_id,author_name,body,customer_facing,status_to) VALUES($1,$2,$3,$4,$5,false,'INVESTIGATING')`, [
            crypto.randomUUID(),
            id,
            actor(req),
            req.user.full_name || req.user.name || 'Staff',
            text(body.note, 2000, 'note'),
          ]);
        }
        await audit(db, req, 'Incident declared', id, {code, severity: body.severity, service: body.service});
        return {id, code};
      });
      res.status(201).json(created);
    }),
  );
  router.patch(
    '/operations/incidents/:id',
    ...route(async (req, res) => {
      const body = req.body || {};
      const action = body.action;
      if (!['update', 'resolve', 'complete_customer_update'].includes(action)) throw fail('Choose a valid incident action.');
      const note = body.note ? text(body.note, 2000, 'update') : '';
      if (action !== 'update' && !note) throw fail('Write the update to record.');
      if (action === 'update' && !note && body.customerFacing === true) throw fail('Write the customer update.');
      await transaction(async db => {
        const row = (await db.query(`SELECT * FROM operations_incidents WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!row) throw fail('Incident not found.', 404);
        if (row.status === 'RESOLVED') throw fail('This incident is already resolved.', 409);
        const sets = [];
        const params = [];
        const add = (column, value) => {
          params.push(value);
          sets.push(`${column}=$${params.length}`);
        };
        let statusTo = null;
        if (action === 'resolve') {
          add('status', 'RESOLVED');
          sets.push('resolved_at=NOW()');
          statusTo = 'RESOLVED';
        } else if (body.status !== undefined) {
          if (!INCIDENT_STATUSES.includes(body.status)) throw fail('Choose Investigating, Identified or Monitoring.');
          add('status', body.status);
          statusTo = body.status;
        }
        if (body.severity !== undefined) {
          if (!INCIDENT_SEVERITIES.includes(body.severity)) throw fail('Choose a severity.');
          add('severity', body.severity);
        }
        if (body.affectedCustomers !== undefined) {
          const affected = Number(body.affectedCustomers);
          if (!Number.isInteger(affected) || affected < 0 || affected > 10000000) throw fail('Enter the number of affected customers as a whole number.');
          add('affected_customers', affected);
        }
        if (body.escalationChannel !== undefined) add('escalation_channel', body.escalationChannel ? text(body.escalationChannel, 60, 'escalation channel') : null);
        if (body.ownerId !== undefined) {
          const owner = (
            await db.query(
              `SELECT id::text AS id,COALESCE(full_name,name,'Agent') AS name FROM users WHERE id::text=$1 AND account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN')`,
              [String(body.ownerId)],
            )
          ).rows[0];
          if (!owner) throw fail('Choose a staff member as the owner.');
          add('owner_id', owner.id);
          add('owner_name', owner.name);
        }
        const customerFacing = action === 'complete_customer_update' || body.customerFacing === true;
        if (action === 'complete_customer_update' || (action === 'resolve' && body.customerFacing === true)) add('customer_update', 'COMPLETED');
        else if (customerFacing && row.customer_update === 'NOT_STARTED') add('customer_update', 'IN_PROGRESS');
        await db.query(`UPDATE operations_incidents SET ${sets.concat('updated_at=NOW()').join(',')} WHERE id=$${params.length + 1}`, [...params, row.id]);
        if (note)
          await db.query(`INSERT INTO operations_incident_updates(id,incident_id,author_id,author_name,body,customer_facing,status_to) VALUES($1,$2,$3,$4,$5,$6,$7)`, [
            crypto.randomUUID(),
            row.id,
            actor(req),
            req.user.full_name || req.user.name || 'Staff',
            note,
            customerFacing,
            statusTo,
          ]);
        await audit(db, req, action === 'resolve' ? 'Incident resolved' : action === 'complete_customer_update' ? 'Incident customer update completed' : 'Incident updated', row.id, {code: row.code, status: statusTo});
      });
      res.json({ok: true});
    }),
  );
  // ---- Staff sharing and recovery ----
  const maskName = name => {
    const value = String(name || 'Unnamed');
    const dot = value.lastIndexOf('.');
    const base = dot > 0 ? value.slice(0, dot) : value;
    const ext = dot > 0 ? value.slice(dot) : '';
    return `${base.slice(0, 2)}${'•'.repeat(Math.min(6, Math.max(base.length - 2, 2)))}${ext}`;
  };
  const shortRef = (prefix, id) => `${prefix}-${String(id).replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase()}`;
  const SHARING_ACTIONS = {revoke_link: 'Revoke link', restore_file: 'Restore file', change_permissions: 'Change permissions'};
  const sharingActionDone = {revoke_link: 'Link revoked', restore_file: 'File restored', change_permissions: 'Permissions updated'};
  const retentionDaysFor = async db => {
    const row = (await optionalRows(`SELECT value FROM operations_settings WHERE key='storage_policy'`))[0];
    return Number({...STORAGE_POLICY_DEFAULTS, ...row?.value}.deletedRetentionDays) || 30;
  };
  router.get(
    '/operations/sharing-assist',
    ...route(async (req, res) => {
      const retention = await retentionDaysFor(database);
      const now = Date.now();
      const [shareRows, deletedRows, tickets, actions] = await Promise.all([
        optionalRows(
          `SELECT sh.id,sh."resourceName",sh."recipientEmail",sh."accessPolicy",sh.status,sh."expiresAt",sh."downloadAllowed",sh."createdById",sh."updatedAt",sh."createdAt",u.email,
            f.id AS "fileId",f.status AS "fileStatus",f.scanned,f.sensitivity
           FROM "SecureShare" sh LEFT JOIN users u ON u.id::text=sh."createdById"
           LEFT JOIN LATERAL (SELECT id,status,scanned,sensitivity FROM "SecureFile" x WHERE x.name=sh."resourceName" AND x."userId"::text=sh."createdById" ORDER BY x."updatedAt" DESC LIMIT 1) f ON true
           ORDER BY sh."createdAt" DESC LIMIT 200`,
        ),
        optionalRows(
          `SELECT f.id,f.name,f."sizeBytes",f."userId",f."updatedAt",u.email FROM "SecureFile" f LEFT JOIN users u ON u.id::text=f."userId"
           WHERE f.status='DELETED' ORDER BY f."updatedAt" DESC LIMIT 200`,
        ),
        optionalRows(
          `SELECT UPPER(COALESCE(status,'OPEN')) AS status FROM support_tickets WHERE (category='Sharing & Permissions' OR subject ~* '(share|sharing|link|permission|recover|restore|delet)') AND UPPER(COALESCE(status,'OPEN')) NOT IN ('RESOLVED','CLOSED')`,
        ),
        optionalRows(
          `SELECT r.id,r.owner_id AS "ownerId",r.owner_name AS "requestedBy",r.status,r.payload,r.created_at AS "createdAt",r.reviewed_at AS "reviewedAt",
            COALESCE(rv.full_name,rv.name) AS "reviewedBy",u.email
           FROM operations_records r LEFT JOIN users rv ON rv.id::text=r.reviewed_by LEFT JOIN users u ON u.id::text=r.payload->>'userId'
           WHERE r.kind='sharing_action' ORDER BY r.created_at DESC LIMIT 40`,
        ),
      ]);
      const pendingTargets = new Map(actions.filter(item => item.status === 'PENDING').map(item => [item.payload.targetId, item.payload.action]));
      const shares = shareRows.map(row => {
        const expired = row.expiresAt && new Date(row.expiresAt).getTime() < now;
        const revoked = row.status === 'REVOKED';
        const fileStatus = row.fileStatus === 'DELETED' ? 'Deleted' : row.fileStatus === 'QUARANTINED' ? 'Quarantined' : row.fileStatus ? 'Available' : 'Unknown';
        const scan = row.fileStatus === 'QUARANTINED' ? 'Flagged' : row.fileStatus === 'DELETED' || !row.fileStatus ? 'Not scanned' : row.scanned ? 'Clean' : 'Not scanned';
        const publicLink = !row.recipientEmail;
        const active = !revoked && !expired && row.status === 'ACTIVE';
        const deletedAt = row.fileStatus === 'DELETED' ? row.updatedAt : null;
        return {
          kind: 'share',
          id: row.id,
          ref: shortRef('SHR', row.id),
          customer: row.email ? maskEmail(row.email) : 'Unknown customer',
          userId: row.createdById,
          file: maskName(row.resourceName),
          scope: publicLink ? 'Anyone (link)' : 'Specific people',
          expiry: row.expiresAt,
          linkStatus: revoked ? 'Revoked' : expired ? 'Expired' : 'Active',
          fileStatus,
          scan,
          lastActivity: row.updatedAt,
          downloads: Boolean(row.downloadAllowed),
          issue: !active || fileStatus !== 'Available',
          review: active && publicLink && (scan !== 'Clean' || !row.expiresAt),
          pending: pendingTargets.get(row.id) ?? (row.fileId ? pendingTargets.get(row.fileId) : undefined) ?? null,
          eligible: {
            revoke: active,
            permissions: active,
            restore: Boolean(row.fileId) && row.fileStatus === 'DELETED' && deletedAt && now - new Date(deletedAt).getTime() <= retention * 86400000,
          },
          targetFileId: row.fileId,
        };
      });
      const deleted = deletedRows.map(row => {
        const age = (now - new Date(row.updatedAt).getTime()) / 86400000;
        const eligible = age <= retention;
        return {
          kind: 'file',
          id: row.id,
          ref: shortRef('FIL', row.id),
          customer: row.email ? maskEmail(row.email) : 'Unknown customer',
          userId: row.userId,
          file: maskName(row.name),
          sizeBytes: Number(row.sizeBytes || 0),
          deletedAt: row.updatedAt,
          daysLeft: Math.max(0, Math.ceil(retention - age)),
          eligible: {revoke: false, permissions: false, restore: eligible},
          pending: pendingTargets.get(row.id) ?? null,
        };
      });
      res.json({
        retentionDays: retention,
        kpis: {
          cases: tickets.length,
          linkIssues: shares.filter(item => item.issue).length,
          recovery: actions.filter(item => item.status === 'PENDING' && item.payload.action === 'restore_file').length,
          securityReview: shares.filter(item => item.review).length,
        },
        shares,
        deleted,
        permissionReview: shares.filter(item => item.review),
        activity: actions.map(item => ({
          id: item.id,
          code: shortRef('APP', item.id),
          at: item.reviewedAt || item.createdAt,
          ref: item.payload.targetKind === 'file' ? shortRef('FIL', item.payload.targetId) : shortRef('SHR', item.payload.targetId),
          customer: item.email ? maskEmail(item.email) : 'Unknown customer',
          action: item.status === 'APPROVED' ? sharingActionDone[item.payload.action] : item.status === 'REJECTED' ? `${SHARING_ACTIONS[item.payload.action]} rejected` : `${SHARING_ACTIONS[item.payload.action]} requested`,
          file: maskName(item.payload.resourceName),
          requestedBy: item.requestedBy,
          ownerId: item.ownerId,
          completedBy: item.reviewedBy || null,
          status: item.status === 'APPROVED' ? 'Completed' : item.status === 'REJECTED' ? 'Rejected' : 'In Review',
          pending: item.status === 'PENDING',
        })),
        me: actor(req),
        admin: isAdmin(req),
      });
    }),
  );
  router.post(
    '/operations/sharing-actions',
    ...route(async (req, res) => {
      const body = req.body || {};
      const action = body.action;
      if (!Object.prototype.hasOwnProperty.call(SHARING_ACTIONS, action)) throw fail('Choose a valid action.');
      if (body.consent !== true) throw fail('Customer consent is required before a request can be submitted.');
      const reason = text(body.reason, 500, 'reason');
      const options = {};
      if (action === 'change_permissions') {
        const days = Number(body.options?.expiresInDays);
        if (![7, 14, 30].includes(days)) throw fail('Choose when the link should expire.');
        options.expiresInDays = days;
        options.disableDownload = body.options?.disableDownload === true;
      }
      const id = await transaction(async db => {
        const retention = await retentionDaysFor(db);
        const target =
          action === 'restore_file'
            ? (
                await db.query(`SELECT id,name AS "resourceName",status,"userId"::text AS "userId","updatedAt" FROM "SecureFile" WHERE id=$1`, [String(body.targetId || '')])
              ).rows[0]
            : (
                await db.query(`SELECT id,"resourceName",status,"createdById" AS "userId","expiresAt" FROM "SecureShare" WHERE id=$1`, [String(body.targetId || '')])
              ).rows[0];
        if (!target) throw fail('The file or link was not found.', 404);
        const grant = (
          await db.query(`SELECT id FROM operations_lookup_grants WHERE id=$1 AND staff_id=$2 AND user_id=$3 AND expires_at>NOW()`, [String(body.grant || ''), actor(req), String(target.userId || '')])
        ).rows[0];
        if (!grant) throw fail('Verify the customer’s identity before submitting this request.', 403);
        if (action === 'restore_file') {
          if (target.status !== 'DELETED') throw fail('This file is not deleted.', 409);
          if ((Date.now() - new Date(target.updatedAt).getTime()) / 86400000 > retention) throw fail(`Files can only be restored within ${retention} days of deletion.`, 409);
        } else {
          if (target.status !== 'ACTIVE' || (target.expiresAt && new Date(target.expiresAt).getTime() < Date.now())) throw fail('This link is not active.', 409);
        }
        const open = await db.query(`SELECT 1 FROM operations_records WHERE kind='sharing_action' AND status='PENDING' AND payload->>'targetId'=$1`, [target.id]);
        if (open.rows.length) throw fail('A request for this item is already awaiting review.', 409);
        const recordId = crypto.randomUUID();
        await db.query(`INSERT INTO operations_records(id,kind,owner_id,owner_name,payload,status) VALUES($1,'sharing_action',$2,$3,$4,'PENDING')`, [
          recordId,
          actor(req),
          req.user.full_name || req.user.name || 'Operator',
          JSON.stringify({action, targetKind: action === 'restore_file' ? 'file' : 'share', targetId: target.id, userId: target.userId, resourceName: target.resourceName, reason, consent: true, options}),
        ]);
        await audit(db, req, `${SHARING_ACTIONS[action]} requested`, recordId, {targetId: target.id, userId: target.userId, reason});
        return recordId;
      });
      res.status(201).json({id, status: 'PENDING'});
    }),
  );
  // ---- Staff communications ----
  const COMM_CHANNELS = ['Email', 'In-App', 'Status Page'];
  const COMM_AUDIENCES = {all: 'All Users', free: 'Free-plan Users', paid: 'Paid-plan Users', status: 'Status Page'};
  const audienceCount = async (db, key) => {
    if (key === 'status') return null;
    const where = key === 'free' ? `AND COALESCE(plan_id,'free')='free'` : key === 'paid' ? `AND COALESCE(plan_id,'free')<>'free'` : '';
    return (await db.query(`SELECT count(*)::int AS n FROM users WHERE account_deleted_at IS NULL ${where}`)).rows[0].n;
  };
  const messageRow = row => ({
    id: row.id,
    subject: row.subject,
    body: row.body,
    channel: row.channel,
    audience: row.audience,
    recipients: row.recipients,
    owner: row.owner_name,
    ownerId: row.owner_id,
    status: row.status,
    delivery: row.delivery_status,
    scheduledAt: row.scheduled_at,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  router.get(
    '/operations/comms-overview',
    ...route(async (req, res) => {
      const view = String(req.query.view || 'all');
      const rows = (await database.query(`SELECT * FROM operations_messages ORDER BY created_at DESC LIMIT 200`)).rows.map(messageRow);
      const templates = (await database.query(`SELECT id,name,channels,subject,body,updated_by AS "updatedBy",updated_at AS "updatedAt" FROM operations_templates ORDER BY updated_at DESC`)).rows;
      const dayAgo = Date.now() - 86400000;
      const weekAgo = Date.now() - 7 * 86400000;
      const recent = rows.filter(item => new Date(item.createdAt).getTime() >= weekAgo);
      const queue = rows.filter(item => (view === 'mine' ? item.ownerId === actor(req) : view === 'review' ? item.status === 'PENDING_REVIEW' : view === 'drafts' ? item.status === 'DRAFT' : true));
      const counts = {};
      for (const key of Object.keys(COMM_AUDIENCES)) counts[key] = await audienceCount(database, key);
      res.json({
        kpis: {
          drafts: rows.filter(item => item.status === 'DRAFT').length,
          pending: rows.filter(item => item.status === 'PENDING_REVIEW').length,
          scheduled: rows.filter(item => item.delivery === 'SCHEDULED').length,
          approvedToday: rows.filter(item => item.status === 'APPROVED' && new Date(item.updatedAt).getTime() >= dayAgo).length,
        },
        queue: queue.slice(0, 50),
        templates,
        audiences: Object.entries(COMM_AUDIENCES).map(([key, label]) => ({key, label, count: counts[key]})),
        channels: COMM_CHANNELS,
        metrics: {
          created: recent.length,
          approved: recent.filter(item => item.status === 'APPROVED').length,
          rejected: recent.filter(item => item.status === 'REJECTED').length,
          awaiting: recent.filter(item => item.status === 'PENDING_REVIEW').length,
        },
        me: actor(req),
        admin: isAdmin(req),
      });
    }),
  );
  router.post(
    '/operations/messages',
    ...route(async (req, res) => {
      const body = req.body || {};
      const subject = text(body.subject, 160, 'subject');
      const message = text(body.body, 5000, 'message');
      if (!COMM_CHANNELS.includes(body.channel)) throw fail('Choose a channel.');
      if (!Object.prototype.hasOwnProperty.call(COMM_AUDIENCES, body.audience)) throw fail('Choose an audience.');
      if ((body.channel === 'Status Page') !== (body.audience === 'status')) throw fail('The Status Page channel is for the Status Page audience only.');
      let scheduledAt = null;
      if (body.scheduledAt) {
        scheduledAt = new Date(body.scheduledAt);
        if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now()) throw fail('Choose a send time in the future.');
      }
      const id = crypto.randomUUID();
      await transaction(async db => {
        const recipients = await audienceCount(db, body.audience);
        await db.query(
          `INSERT INTO operations_messages(id,subject,body,channel,audience,recipients,template_id,owner_id,owner_name,status,scheduled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, subject, message, body.channel, COMM_AUDIENCES[body.audience], recipients, body.templateId ? String(body.templateId).slice(0, 60) : null, actor(req), req.user.full_name || req.user.name || 'Staff', body.submit === true ? 'PENDING_REVIEW' : 'DRAFT', scheduledAt],
        );
        await audit(db, req, body.submit === true ? 'Message sent for review' : 'Message draft saved', id, {channel: body.channel, audience: COMM_AUDIENCES[body.audience]});
      });
      res.status(201).json({id, status: body.submit === true ? 'PENDING_REVIEW' : 'DRAFT'});
    }),
  );
  router.patch(
    '/operations/messages/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      if (!['submit', 'approve', 'reject', 'delete'].includes(action)) throw fail('Choose a valid action.');
      await transaction(async db => {
        const row = (await db.query(`SELECT * FROM operations_messages WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!row) throw fail('Message not found.', 404);
        if (action === 'submit' || action === 'delete') {
          if (row.owner_id !== actor(req) && !isAdmin(req)) throw fail('Only the author can change this draft.', 403);
          if (row.status !== 'DRAFT') throw fail('Only drafts can be changed.', 409);
          if (action === 'delete') await db.query(`DELETE FROM operations_messages WHERE id=$1`, [row.id]);
          else await db.query(`UPDATE operations_messages SET status='PENDING_REVIEW',updated_at=NOW() WHERE id=$1`, [row.id]);
          return audit(db, req, action === 'delete' ? 'Message draft deleted' : 'Message sent for review', row.id);
        }
        if (!isAdmin(req)) throw fail('A manager or administrator must review messages.', 403);
        if (row.status !== 'PENDING_REVIEW') throw fail('This message is not awaiting review.', 409);
        if (row.owner_id === actor(req)) throw fail('Another reviewer must review your message.', 403);
        const note = req.body?.note ? text(req.body.note, 500, 'note') : null;
        const approved = action === 'approve';
        const queued = approved && row.scheduled_at && new Date(row.scheduled_at).getTime() > Date.now();
        await db.query(`UPDATE operations_messages SET status=$2,delivery_status=$3,reviewed_by=$4,reviewed_at=NOW(),review_note=$5,updated_at=NOW() WHERE id=$1`, [row.id, approved ? 'APPROVED' : 'REJECTED', queued ? 'SCHEDULED' : 'NOT_SENT', actor(req), note]);
        await audit(db, req, approved ? 'Message approved' : 'Message rejected', row.id, {note});
      });
      res.json({ok: true});
    }),
  );

  // ---- Staff knowledge base ----
  const KB_CATEGORIES = ['Account Access', 'Storage & Sync', 'Sharing & Recovery', 'Billing & Plans', 'Security & Privacy', 'Mobile & Desktop'];
  const kbSelect = `SELECT a.id,a.title,a.category,a.summary,a.read_minutes AS "readMinutes",a.views,a.updated_at AS "updatedAt",a.updated_by AS "updatedBy",
      (SELECT count(*) FROM operations_kb_feedback f WHERE f.article_id=a.id AND f.helpful)::int AS up,(SELECT count(*) FROM operations_kb_feedback f WHERE f.article_id=a.id)::int AS votes
    FROM operations_kb_articles a WHERE a.status='APPROVED'`;
  const kbShape = row => ({...row, helpful: row.votes ? Math.round((row.up / row.votes) * 100) : null});
  router.get(
    '/operations/kb',
    ...route(async (req, res) => {
      const articles = (await database.query(`${kbSelect} ORDER BY a.updated_at DESC LIMIT 500`)).rows.map(kbShape);
      const mine = (
        await database.query(`SELECT id,article_id AS "articleId",title,status,created_at AS "createdAt" FROM operations_kb_suggestions WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 10`, [actor(req)])
      ).rows;
      const pending = isAdmin(req)
        ? (await database.query(`SELECT id,article_id AS "articleId",title,category,body,note,owner_id AS "ownerId",owner_name AS "author",created_at AS "createdAt" FROM operations_kb_suggestions WHERE status='PENDING' ORDER BY created_at LIMIT 50`)).rows
        : [];
      const byViews = [...articles].sort((a, b) => b.views - a.views || (b.helpful ?? 0) - (a.helpful ?? 0));
      res.json({
        categories: KB_CATEGORIES.map(name => ({name, count: articles.filter(item => item.category === name).length})),
        featured: byViews[0] ?? null,
        popular: byViews.slice(0, 5),
        recent: articles.slice(0, 5),
        articles,
        mine,
        pending,
        admin: isAdmin(req),
        me: actor(req),
      });
    }),
  );
  router.get(
    '/operations/kb/:id',
    ...route(async (req, res) => {
      const row = (await database.query(`SELECT body FROM operations_kb_articles WHERE id=$1 AND status='APPROVED'`, [req.params.id])).rows[0];
      if (!row) throw fail('Article not found.', 404);
      await database.query(`UPDATE operations_kb_articles SET views=views+1 WHERE id=$1`, [req.params.id]);
      const meta = (await database.query(`${kbSelect} AND a.id=$1`, [req.params.id])).rows[0];
      const mine = (await database.query(`SELECT helpful FROM operations_kb_feedback WHERE article_id=$1 AND user_id=$2`, [req.params.id, actor(req)])).rows[0];
      res.json({...kbShape(meta), body: row.body, myVote: mine ? mine.helpful : null});
    }),
  );
  router.post(
    '/operations/kb/:id/feedback',
    ...route(async (req, res) => {
      if (typeof req.body?.helpful !== 'boolean') throw fail('Choose helpful or not helpful.');
      const exists = await database.query(`SELECT 1 FROM operations_kb_articles WHERE id=$1 AND status='APPROVED'`, [req.params.id]);
      if (!exists.rows.length) throw fail('Article not found.', 404);
      await database.query(
        `INSERT INTO operations_kb_feedback(article_id,user_id,helpful) VALUES($1,$2,$3) ON CONFLICT(article_id,user_id) DO UPDATE SET helpful=EXCLUDED.helpful,created_at=NOW()`,
        [req.params.id, actor(req), req.body.helpful],
      );
      res.json({ok: true});
    }),
  );
  router.post(
    '/operations/kb-suggestions',
    ...route(async (req, res) => {
      const body = req.body || {};
      const title = text(body.title, 160, 'title');
      const content = text(body.body, 8000, 'article text');
      if (!KB_CATEGORIES.includes(body.category)) throw fail('Choose a category.');
      let articleId = null;
      if (body.articleId) {
        const exists = await database.query(`SELECT id FROM operations_kb_articles WHERE id=$1 AND status='APPROVED'`, [String(body.articleId)]);
        if (!exists.rows.length) throw fail('Article not found.', 404);
        articleId = exists.rows[0].id;
      }
      const note = body.note ? text(body.note, 500, 'note') : null;
      const id = crypto.randomUUID();
      await transaction(async db => {
        await db.query(`INSERT INTO operations_kb_suggestions(id,article_id,title,category,body,note,owner_id,owner_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, articleId, title, body.category, content, note, actor(req), req.user.full_name || req.user.name || 'Staff']);
        await audit(db, req, articleId ? 'Article edit suggested' : 'Article suggested', id, {title});
      });
      res.status(201).json({id});
    }),
  );
  router.post(
    '/operations/kb-suggestions/:id/decision',
    ...route(async (req, res) => {
      const decision = req.body?.decision;
      if (!['APPROVED', 'REJECTED'].includes(decision)) throw fail('Choose Approve or Reject.');
      await transaction(async db => {
        const row = (await db.query(`SELECT * FROM operations_kb_suggestions WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!row) throw fail('Suggestion not found.', 404);
        if (row.status !== 'PENDING') throw fail('This suggestion has already been reviewed.', 409);
        if (row.owner_id === actor(req)) throw fail('Another editor must review your suggestion.', 403);
        if (decision === 'APPROVED') {
          const minutes = Math.min(30, Math.max(1, Math.ceil(row.body.split(/\s+/).length / 200)));
          const summary = row.body.replace(/\s+/g, ' ').slice(0, 160);
          if (row.article_id) {
            const done = await db.query(`UPDATE operations_kb_articles SET title=$2,category=$3,body=$4,summary=$5,read_minutes=$6,updated_by=$7,updated_at=NOW() WHERE id=$1 RETURNING id`, [row.article_id, row.title, row.category, row.body, summary, minutes, row.owner_name]);
            if (!done.rows.length) throw fail('The article no longer exists.', 409);
          } else await db.query(`INSERT INTO operations_kb_articles(id,title,category,summary,body,read_minutes,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7)`, [`kb-${crypto.randomUUID().slice(0, 8)}`, row.title, row.category, summary, row.body, minutes, row.owner_name]);
        }
        await db.query(`UPDATE operations_kb_suggestions SET status=$2,reviewed_by=$3,reviewed_at=NOW() WHERE id=$1`, [row.id, decision, actor(req)]);
        await audit(db, req, decision === 'APPROVED' ? 'Article suggestion published' : 'Article suggestion rejected', row.id, {title: row.title});
      });
      res.json({ok: true});
    }, true),
  );
  // ---- Staff reports ----
  const REPORT_PRIORITY = value => (['HIGH', 'URGENT', 'PRIORITY', 'CRITICAL'].includes(value) ? 'High' : value === 'LOW' ? 'Low' : 'Medium');
  router.get(
    '/operations/reports',
    ...route(async (req, res) => {
      const dateOf = (value, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? new Date(`${value}T00:00:00Z`) : fallback);
      const todayStart = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
      let to = dateOf(req.query.to, todayStart);
      let from = dateOf(req.query.from, new Date(to.getTime() - 29 * 86400000));
      if (from > to) throw fail('The start date must be before the end date.');
      if (to.getTime() - from.getTime() > 90 * 86400000) throw fail('Choose a range of 90 days or less.');
      const end = new Date(to.getTime() + 86400000);
      const days = Math.round((end - from) / 86400000);
      const prevFrom = new Date(from.getTime() - days * 86400000);
      const teamFilter = req.query.team ? String(req.query.team).slice(0, 80) : '';
      const priorityFilter = ['High', 'Medium', 'Low'].includes(req.query.priority) ? req.query.priority : '';
      const rows = (
        await database.query(
          `SELECT t.id,t.category,UPPER(COALESCE(t.priority,'MEDIUM')) AS priority,t.created_at AS "createdAt",t.resolved_at AS "resolvedAt",COALESCE(a.full_name,a.name) AS assignee,tm.name AS team
           FROM support_tickets t LEFT JOIN users a ON a.id::text=t.assignee_id
           LEFT JOIN operations_user_teams ut ON ut.user_id=t.assignee_id LEFT JOIN operations_teams tm ON tm.id=ut.team_id
           WHERE (t.created_at>=$1 AND t.created_at<$2) OR (t.resolved_at>=$1 AND t.resolved_at<$2) LIMIT 30000`,
          [prevFrom, end],
        )
      ).rows
        .map(row => ({...row, priority: REPORT_PRIORITY(row.priority), category: row.category || 'General'}))
        .filter(row => (!teamFilter || row.team === teamFilter) && (!priorityFilter || row.priority === priorityFilter));
      const SLA = {High: 4, Medium: 12, Low: 24};
      const hours = row => (new Date(row.resolvedAt) - new Date(row.createdAt)) / 3600000;
      const inRange = (value, a, b) => value && new Date(value) >= a && new Date(value) < b;
      const stats = (a, b) => {
        const resolved = rows.filter(row => inRange(row.resolvedAt, a, b));
        const met = resolved.filter(row => hours(row) <= SLA[row.priority]).length;
        return {
          created: rows.filter(row => inRange(row.createdAt, a, b)).length,
          resolved: resolved.length,
          avgHours: resolved.length ? resolved.reduce((sum, row) => sum + hours(row), 0) / resolved.length : null,
          slaMet: resolved.length ? (met / resolved.length) * 100 : null,
        };
      };
      const current = stats(from, end);
      const previous = stats(prevFrom, from);
      const series = [];
      for (let d = 0; d < days; d += 1) {
        const a = new Date(from.getTime() + d * 86400000);
        const b = new Date(a.getTime() + 86400000);
        const s = stats(a, b);
        series.push({day: a.toISOString().slice(0, 10), created: s.created, resolved: s.resolved, avgHours: s.avgHours});
      }
      const resolvedNow = rows.filter(row => inRange(row.resolvedAt, from, end));
      const group = (keyOf, label) => {
        const map = new Map();
        resolvedNow.forEach(row => {
          const key = keyOf(row) || 'Unassigned';
          const item = map.get(key) || {[label]: key, resolved: 0, hours: 0, met: 0};
          item.resolved += 1;
          item.hours += hours(row);
          item.met += hours(row) <= SLA[row.priority] ? 1 : 0;
          map.set(key, item);
        });
        return map;
      };
      const createdRows = rows.filter(row => inRange(row.createdAt, from, end));
      const catCreated = new Map();
      createdRows.forEach(row => catCreated.set(row.category, (catCreated.get(row.category) || 0) + 1));
      const catResolved = group(row => row.category, 'name');
      const categories = Array.from(catCreated, ([name, cases]) => {
        const r = catResolved.get(name);
        return {name, cases, percent: createdRows.length ? (cases / createdRows.length) * 100 : 0, avgHours: r ? r.hours / r.resolved : null, slaMet: r ? (r.met / r.resolved) * 100 : null};
      }).sort((a, b) => b.cases - a.cases);
      const team = Array.from(group(row => row.assignee, 'name').values())
        .map(item => ({name: item.name, resolved: item.resolved, avgHours: item.hours / item.resolved, slaMet: (item.met / item.resolved) * 100}))
        .sort((a, b) => b.resolved - a.resolved);
      const priorities = ['High', 'Medium', 'Low'].map(name => ({name, cases: createdRows.filter(row => row.priority === name).length}));
      const teams = (await database.query(`SELECT name FROM operations_teams ORDER BY name LIMIT 50`)).rows.map(row => row.name);
      res.json({from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days, current, previous, series, categories, team, priorities, totalCreated: createdRows.length, teams, slaTargets: SLA});
    }),
  );

  // ---- Staff shift handoff ----
  const HANDOFF_ITEMS = ['cases', 'callbacks', 'incidents', 'approvals'];
  const handoffLive = async () => {
    const [tickets, incidents, approvals, noted] = await Promise.all([
      database.query(
        `SELECT t.id,t.ticket_no AS "no",t.subject,UPPER(COALESCE(t.priority,'MEDIUM')) AS priority,UPPER(COALESCE(t.status,'OPEN')) AS status,t.escalated_at AS "escalatedAt",t.first_response_at AS "firstResponseAt",
          t.created_at AS "createdAt",t.assignee_id AS "assigneeId",COALESCE(a.full_name,a.name) AS owner,u.email
         FROM support_tickets t LEFT JOIN users a ON a.id::text=t.assignee_id LEFT JOIN users u ON u.id::text=t.user_id
         WHERE UPPER(COALESCE(t.status,'OPEN')) NOT IN ('RESOLVED','CLOSED') ORDER BY t.created_at LIMIT 2000`,
      ),
      database.query(`SELECT id,code,title,severity,service,region,customer_update,owner_name FROM operations_incidents WHERE status<>'RESOLVED' ORDER BY created_at LIMIT 50`),
      database.query(
        `SELECT (SELECT count(*) FROM operations_records WHERE status='PENDING' AND kind IN ('review','policy_change','sharing_action'))::int +
                (SELECT count(*) FROM operations_messages WHERE status='PENDING_REVIEW')::int +
                (SELECT count(*) FROM operations_kb_suggestions WHERE status='PENDING')::int AS n`,
      ),
      database.query(`SELECT count(*)::int AS n FROM operations_handoff_notes WHERE created_at>COALESCE((SELECT max(created_at) FROM operations_handoffs),'-infinity')`),
    ]);
    const now = Date.now();
    const SLA = {High: 4, Medium: 12, Low: 24};
    const cases = tickets.rows.map(row => {
      const priority = REPORT_PRIORITY(row.priority);
      const due = new Date(new Date(row.createdAt).getTime() + SLA[priority] * 3600000);
      const paused = row.status === 'WAITING';
      return {
        kind: 'case',
        id: row.id,
        ref: `ISC-${1000 + Number(row.no)}`,
        sub: row.email ? maskEmail(row.email) : 'Unknown customer',
        issue: row.subject,
        priority,
        owner: row.owner,
        next: row.escalatedAt ? 'Follow up on the escalation' : paused ? 'Waiting on the customer; check for a reply' : !row.assigneeId ? 'Assign an owner' : !row.firstResponseAt ? 'Send the first response' : 'Continue the case and update the customer',
        due: paused ? null : due.toISOString(),
        overdue: !paused && due.getTime() < now,
        needsResponseToday: !paused && due.getTime() - now < 24 * 3600000,
        waiting: paused,
        awaitingReply: !row.firstResponseAt,
      };
    });
    const incidentItems = incidents.rows.map(row => ({
      kind: 'incident', id: row.id, ref: row.code, sub: [row.service, row.region].filter(Boolean).join(' · '), issue: row.title, priority: row.severity === 'Minor' ? 'Medium' : 'High', owner: row.owner_name,
      next: row.customer_update === 'COMPLETED' ? 'Monitor and update the status page' : 'Post a customer update', due: null, overdue: false,
    }));
    return {cases, incidentItems, approvals: approvals.rows[0].n, notes: noted.rows[0].n};
  };
  router.get(
    '/operations/handoff-overview',
    ...route(async (req, res) => {
      const live = await handoffLive();
      const rank = {High: 0, Medium: 1, Low: 2};
      const items = [...live.incidentItems, ...live.cases.filter(item => !item.waiting)].sort((a, b) => (a.kind === 'incident' ? -1 : 0) - (b.kind === 'incident' ? -1 : 0) || rank[a.priority] - rank[b.priority] || String(a.due).localeCompare(String(b.due)));
      const range = req.query.range === '30' ? 30 : 7;
      const history = (
        await database.query(
          `SELECT h.id,h.from_name AS "fromName",h.to_name AS "toName",h.status,h.snapshot,h.summary,h.created_at AS "createdAt",h.acknowledged_at AS "acknowledgedAt"
           FROM operations_handoffs h WHERE h.created_at>NOW()-make_interval(days => $1::int) ORDER BY h.created_at DESC LIMIT 100`,
          [range],
        )
      ).rows;
      const current = (
        await database.query(
          `SELECT id,from_id AS "fromId",from_name AS "fromName",to_id AS "toId",to_name AS "toName",summary,checklist,snapshot,created_at AS "createdAt" FROM operations_handoffs WHERE status='PENDING' ORDER BY created_at DESC LIMIT 1`,
        )
      ).rows[0] ?? null;
      const notes = (await database.query(`SELECT id,author_id AS "authorId",author_name AS "authorName",body,created_at AS "createdAt" FROM operations_handoff_notes ORDER BY created_at DESC LIMIT 12`)).rows;
      const staff = (
        await database.query(`SELECT id::text AS id,COALESCE(full_name,name,'Staff') AS name FROM users WHERE account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(operations_suspended,false)=false ORDER BY 2 LIMIT 100`)
      ).rows;
      res.json({
        kpis: {open: live.cases.length, priority: live.cases.filter(item => item.priority === 'High').length, priorityToday: live.cases.filter(item => item.priority === 'High' && item.needsResponseToday).length, incidents: live.incidentItems.length, notes: live.notes},
        counts: {cases: live.cases.length, callbacks: live.cases.filter(item => item.awaitingReply).length, incidents: live.incidentItems.length, approvals: live.approvals},
        items: items.slice(0, 8),
        totalItems: items.length,
        current,
        notes,
        history,
        staff,
        me: actor(req),
      });
    }),
  );
  router.post(
    '/operations/handoffs',
    ...route(async (req, res) => {
      const toId = String(req.body?.toId || '');
      const summary = req.body?.summary ? text(req.body.summary, 2000, 'handoff summary') : '';
      const id = await transaction(async db => {
        const to = (await db.query(`SELECT id::text AS id,COALESCE(full_name,name,'Staff') AS name FROM users WHERE id::text=$1 AND account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN')`, [toId])).rows[0];
        if (!to) throw fail('Choose the incoming staff member.');
        if (to.id === actor(req)) throw fail('Choose someone other than yourself.');
        const open = await db.query(`SELECT 1 FROM operations_handoffs WHERE status='PENDING'`);
        if (open.rows.length) throw fail('A handoff is already waiting to be acknowledged.', 409);
        const live = await handoffLive();
        const snapshot = {items: live.cases.length, incidents: live.incidentItems.length, notes: live.notes};
        const handoffId = crypto.randomUUID();
        await db.query(`INSERT INTO operations_handoffs(id,from_id,from_name,to_id,to_name,summary,snapshot,checklist) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [
          handoffId, actor(req), req.user.full_name || req.user.name || 'Staff', to.id, to.name, summary, JSON.stringify(snapshot), JSON.stringify({cases: false, callbacks: false, incidents: false, approvals: false}),
        ]);
        await audit(db, req, 'Shift handoff created', handoffId, {to: to.name, ...snapshot});
        return handoffId;
      });
      res.status(201).json({id});
    }),
  );
  router.patch(
    '/operations/handoffs/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      if (!['check', 'acknowledge', 'cancel'].includes(action)) throw fail('Choose a valid action.');
      await transaction(async db => {
        const row = (await db.query(`SELECT * FROM operations_handoffs WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!row) throw fail('Handoff not found.', 404);
        if (row.status !== 'PENDING') throw fail('This handoff is already closed.', 409);
        if (action === 'check') {
          if (row.from_id !== actor(req)) throw fail('Only the outgoing owner completes the checklist.', 403);
          if (!HANDOFF_ITEMS.includes(req.body?.item) || typeof req.body?.done !== 'boolean') throw fail('Choose a checklist item.');
          await db.query(`UPDATE operations_handoffs SET checklist=checklist||$2::jsonb WHERE id=$1`, [row.id, JSON.stringify({[req.body.item]: req.body.done})]);
        } else if (action === 'cancel') {
          if (row.from_id !== actor(req) && !isAdmin(req)) throw fail('Only the outgoing owner can cancel.', 403);
          await db.query(`UPDATE operations_handoffs SET status='CANCELLED' WHERE id=$1`, [row.id]);
          await audit(db, req, 'Shift handoff cancelled', row.id);
        } else {
          if (row.to_id !== actor(req)) throw fail('Only the incoming staff member can acknowledge.', 403);
          if (!HANDOFF_ITEMS.every(item => row.checklist[item] === true)) throw fail('The outgoing owner has not completed the checklist.', 409);
          await db.query(`UPDATE operations_handoffs SET status='ACKNOWLEDGED',acknowledged_at=NOW() WHERE id=$1`, [row.id]);
          await audit(db, req, 'Shift handoff acknowledged', row.id, {from: row.from_name});
        }
      });
      res.json({ok: true});
    }),
  );
  router.post(
    '/operations/handoff-notes',
    ...route(async (req, res) => {
      const body = text(req.body?.body, 1000, 'note');
      const id = crypto.randomUUID();
      await transaction(async db => {
        await db.query(`INSERT INTO operations_handoff_notes(id,author_id,author_name,body) VALUES($1,$2,$3,$4)`, [id, actor(req), req.user.full_name || req.user.name || 'Staff', body]);
        await audit(db, req, 'Shift note added', id);
      });
      res.status(201).json({id});
    }),
  );
  // ---- Staff availability ----
  const STAFF_STATUSES = ['AVAILABLE', 'BUSY', 'AWAY'];
  router.get(
    '/operations/staff-me',
    ...route(async (req, res) => {
      const status = (await database.query(`SELECT status,updated_at AS "updatedAt" FROM operations_staff_status WHERE user_id=$1`, [actor(req)])).rows[0];
      const team = (await database.query(`SELECT t.name FROM operations_user_teams ut JOIN operations_teams t ON t.id=ut.team_id WHERE ut.user_id=$1`, [actor(req)])).rows[0];
      const handoff = (await database.query(`SELECT to_name AS "toName",from_id AS "fromId" FROM operations_handoffs WHERE status='PENDING' AND (from_id=$1 OR to_id=$1) LIMIT 1`, [actor(req)])).rows[0];
      res.json({
        name: req.user.full_name || req.user.name || 'Staff',
        role: String(req.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff Member' : 'Administrator',
        status: status?.status || 'AVAILABLE',
        team: team?.name || null,
        handoffPending: Boolean(handoff),
      });
    }),
  );
  router.put(
    '/operations/staff-me',
    ...route(async (req, res) => {
      const status = String(req.body?.status || '').toUpperCase();
      if (!STAFF_STATUSES.includes(status)) throw fail('Choose Available, Busy or Away.');
      await transaction(async db => {
        await db.query(`INSERT INTO operations_staff_status(user_id,status) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET status=EXCLUDED.status,updated_at=NOW()`, [actor(req), status]);
        await audit(db, req, 'Staff availability changed', actor(req), {status});
      });
      res.json({status});
    }),
  );
  // ---- Complaints map: support cases aggregated by customer country, with case routing and escalation ----
  // Only counts per country are returned for the map; the case list is masked (no names or emails) and every
  // assign/escalate action goes through PATCH /operations/tickets/:id, which writes the audit trail used for the route trace.
  const COMPLAINT_DAYS = [30, 90, 365];
  const complaintRows = async (req, {days, category}) =>
    (
      await database.query(
        `SELECT t.id,t.ticket_no AS no,t.subject,COALESCE(NULLIF(t.category,''),'General') AS category,UPPER(COALESCE(t.status,'OPEN')) AS status,
          UPPER(COALESCE(t.priority,'MEDIUM')) AS priority,t.assignee_id AS "assigneeId",COALESCE(a.full_name,a.name) AS "assigneeName",
          t.escalated_at AS "escalatedAt",t.created_at AS "createdAt",t.user_id AS "userId",to_jsonb(u)->'registration_profile'->>'country' AS country
         FROM support_tickets t
         LEFT JOIN users u ON u.id::text=t.user_id
         LEFT JOIN users a ON a.id::text=t.assignee_id
         WHERE (t.created_at > NOW() - make_interval(days => $1::int) OR UPPER(COALESCE(t.status,'OPEN')) NOT IN ('RESOLVED','CLOSED'))
           AND ($2::text = '' OR COALESCE(NULLIF(t.category,''),'General') = $2)
         ORDER BY t.created_at DESC LIMIT 5000`,
        [days, category],
      )
    ).rows;
  const complaintFilters = req => ({
    days: COMPLAINT_DAYS.includes(Number(req.query.days)) ? Number(req.query.days) : 90,
    category: String(req.query.category || '').slice(0, 60),
  });
  const complaintShape = row => {
    const resolved = ['RESOLVED', 'CLOSED'].includes(row.status);
    const country = resolveCountry(row.country);
    return {
      id: row.id,
      reference: `ISC-${Number(row.no) + 1000}`,
      subject: row.subject,
      category: row.category,
      status: resolved ? 'Resolved' : row.escalatedAt ? 'Escalated' : row.status === 'IN_PROGRESS' ? 'In Progress' : row.status === 'WAITING' ? 'Waiting' : 'Open',
      priority: ['HIGH', 'URGENT', 'PRIORITY', 'CRITICAL'].includes(row.priority) ? 'High' : row.priority === 'LOW' ? 'Low' : 'Medium',
      resolved,
      escalated: Boolean(row.escalatedAt) && !resolved,
      assigneeId: row.assigneeId || null,
      assigneeName: row.assigneeName || null,
      createdAt: row.createdAt,
      ageHours: Math.max(0, Math.round((Date.now() - new Date(row.createdAt).getTime()) / 3600000)),
      customer: row.userId ? maskId(row.userId) : '—',
      countryCode: country?.code || 'UNLOCATED',
    };
  };
  router.get(
    '/operations/complaints-map',
    ...route(async (req, res) => {
      const filters = complaintFilters(req);
      const cases = (await complaintRows(req, filters)).map(complaintShape);
      const byCountry = new Map();
      for (const item of cases) {
        const entry = byCountry.get(item.countryCode) || {code: item.countryCode, total: 0, open: 0, escalated: 0, unassigned: 0, resolved: 0, ageSum: 0, categories: new Map()};
        entry.total += 1;
        if (item.resolved) entry.resolved += 1;
        else {
          entry.open += 1;
          entry.ageSum += item.ageHours;
          if (item.escalated) entry.escalated += 1;
          if (!item.assigneeId) entry.unassigned += 1;
        }
        entry.categories.set(item.category, (entry.categories.get(item.category) || 0) + 1);
        byCountry.set(item.countryCode, entry);
      }
      const countries = [];
      let unlocated = 0;
      let noCountry = null;
      for (const entry of byCountry.values()) {
        if (entry.code === 'UNLOCATED') {
          unlocated = entry.open;
          noCountry = {code: 'UNLOCATED', name: 'No country on file', region: 'OTHER', regionName: 'Unknown', lat: 0, lng: 0, total: entry.total, open: entry.open, escalated: entry.escalated, unassigned: entry.unassigned, resolved: entry.resolved, avgAgeHours: entry.open ? Math.round(entry.ageSum / entry.open) : 0, topCategories: [...entry.categories.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([name, count]) => ({name, count}))};
          continue;
        }
        const info = byCode.get(entry.code);
        countries.push({
          code: entry.code,
          name: info.name,
          region: info.region,
          regionName: REGIONS[info.region] || info.region,
          lat: info.lat,
          lng: info.lng,
          total: entry.total,
          open: entry.open,
          escalated: entry.escalated,
          unassigned: entry.unassigned,
          resolved: entry.resolved,
          avgAgeHours: entry.open ? Math.round(entry.ageSum / entry.open) : 0,
          topCategories: [...entry.categories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => ({name, count})),
        });
      }
      countries.sort((a, b) => b.open - a.open || b.total - a.total);
      const openCases = cases.filter(item => !item.resolved);
      res.json({
        days: filters.days,
        category: filters.category,
        categories: [...new Set(cases.map(item => item.category))].sort(),
        totals: {
          total: cases.length,
          open: openCases.length,
          escalated: openCases.filter(item => item.escalated).length,
          unassigned: openCases.filter(item => !item.assigneeId).length,
          unlocated,
          countries: countries.length,
        },
        countries,
        noCountry,
        scope: isAdmin(req) ? 'admin' : 'staff',
      });
    }),
  );
  router.get(
    '/operations/complaints-map/cases',
    ...route(async (req, res) => {
      const filters = complaintFilters(req);
      const code = String(req.query.countryCode || '').toUpperCase();
      if (!/^([A-Z]{2}|UNLOCATED)$/.test(code)) throw fail('Choose a country.');
      const view = ['open', 'escalated', 'unassigned', 'all'].includes(req.query.view) ? req.query.view : 'open';
      let list = (await complaintRows(req, filters)).map(complaintShape).filter(item => item.countryCode === code);
      if (view === 'open') list = list.filter(item => !item.resolved);
      if (view === 'escalated') list = list.filter(item => item.escalated);
      if (view === 'unassigned') list = list.filter(item => !item.resolved && !item.assigneeId);
      list.sort((a, b) => Number(b.escalated) - Number(a.escalated) || b.ageHours - a.ageHours);
      // Administrators can route a case to anyone on the team; staff can only take a case themselves.
      const me = actor(req);
      const agents = isAdmin(req)
        ? (
            await database.query(
              `SELECT id::text AS id,COALESCE(full_name,name,email) AS name FROM users
               WHERE account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(operations_suspended,false)=false ORDER BY 2 LIMIT 200`,
            )
          ).rows
        : [{id: me, name: req.user.full_name || req.user.name || 'Me'}];
      res.json({countryCode: code, total: list.length, cases: list.slice(0, 60), agents, me, admin: isAdmin(req)});
    }),
  );
  // Route trace: where a case came from and every hand-off since (creation, assignment, escalation, status), from the audit trail.
  router.get(
    '/operations/tickets/:id/route',
    ...route(async (req, res) => {
      const ticket = (
        await database.query(
          `SELECT t.id,t.ticket_no AS no,t.subject,UPPER(COALESCE(t.status,'OPEN')) AS status,t.created_at AS "createdAt",t.escalated_at AS "escalatedAt",
            t.escalated_by AS "escalatedBy",t.escalation_reason AS "escalationReason",COALESCE(a.full_name,a.name) AS "assigneeName"
           FROM support_tickets t LEFT JOIN users a ON a.id::text=t.assignee_id WHERE t.id=$1`,
          [req.params.id],
        )
      ).rows[0];
      if (!ticket) throw fail('Case not found.', 404);
      const events = (
        await database.query(
          `SELECT action,actor_name AS "by",detail,created_at AS "at" FROM operations_audit
           WHERE target=$1 AND action IN ('Ticket created','Ticket assigned','Ticket unassigned','Ticket escalated','Ticket status changed','Case status updated') ORDER BY created_at LIMIT 100`,
          [ticket.id],
        )
      ).rows;
      const names = new Map(
        (
          await database.query(`SELECT id::text AS id,COALESCE(full_name,name) AS name FROM users WHERE id::text = ANY($1::text[])`, [
            events.map(event => event.detail?.assigneeId).filter(Boolean),
          ])
        ).rows.map(row => [row.id, row.name]),
      );
      const steps = [{at: ticket.createdAt, action: 'Case received', by: 'Customer', note: null}];
      for (const event of events) {
        if (event.action === 'Ticket created') continue;
        const detail = event.detail || {};
        steps.push({
          at: event.at,
          action: event.action === 'Ticket assigned' ? 'Assigned' : event.action === 'Ticket unassigned' ? 'Unassigned' : event.action === 'Ticket escalated' ? 'Escalated' : 'Status changed',
          by: event.by,
          note:
            event.action === 'Ticket assigned' ? `To ${names.get(detail.assigneeId) || 'a staff member'}`
            : event.action === 'Ticket escalated' ? detail.reason || null
            : detail.status ? String(detail.status).replace('_', ' ').toLowerCase() : null,
        });
      }
      res.json({
        id: ticket.id,
        reference: `ISC-${Number(ticket.no) + 1000}`,
        subject: ticket.subject,
        status: ticket.status,
        currentOwner: ticket.assigneeName || null,
        escalated: Boolean(ticket.escalatedAt),
        steps,
      });
    }),
  );
  // ---- Global user map (aggregated by country and region; never individual users) ----
  const GEO_METRICS = ['users', 'newRegistrations', 'verified', 'plans'];
  const GEO_STATUSES = ['active', 'suspended'];
  const mapSnapshots = new Map();
  router.get(
    ['/operations/geo-map', '/global-user-map/countries', '/global-user-map/regions', '/global-user-map/trends', '/global-user-map/insights', '/global-user-map/support-coverage', '/operations/global-user-map/countries', '/operations/global-user-map/regions', '/operations/global-user-map/trends', '/operations/global-user-map/insights', '/operations/global-user-map/support-coverage'],
    ...route(async (req, res) => {
      const resource = req.path.split('/').pop();
      const key = JSON.stringify(['from', 'to', 'metric', 'status', 'plan', 'granularity', 'countryCode', 'regionCode'].map(name => [name, req.query[name] || '']));
      const compute = async () => {
      const dateOf = (value, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? new Date(`${value}T00:00:00Z`) : fallback);
      const todayStart = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
      const to = dateOf(req.query.to, todayStart);
      const from = dateOf(req.query.from, new Date(to.getTime() - 364 * 86400000));
      if (from > to) throw fail('The start date must be before the end date.');
      if (to.getTime() - from.getTime() > 3 * 366 * 86400000) throw fail('Choose a range of three years or less.');
      const end = new Date(to.getTime() + 86400000);
      const metric = GEO_METRICS.includes(req.query.metric) ? req.query.metric : 'users';
      const status = GEO_STATUSES.includes(req.query.status) ? req.query.status : '';
      const plan = /^[a-z0-9_-]{1,32}$/.test(String(req.query.plan || '')) ? String(req.query.plan) : '';
      const granularity = ['day', 'week', 'month'].includes(req.query.granularity) ? req.query.granularity : 'month';
      const users = (
        await database.query(
          `SELECT COALESCE(u.plan_id,'free') AS plan,COALESCE(u.operations_suspended,false) AS suspended,
            COALESCE((to_jsonb(u)->>'email_verified')::boolean,false) AS verified,
            COALESCE(to_jsonb(u)->>'created_at',to_jsonb(u)->>'createdAt') AS "createdAt",
            to_jsonb(u)->'registration_profile'->>'country' AS country,
            EXISTS(SELECT 1 FROM user_mfa_settings m WHERE m.user_id::text=u.id::text AND m.enabled) AS mfa
           FROM users u WHERE u.account_deleted_at IS NULL`,
        ).catch(async error => {
          if (error.code !== '42P01') throw error;
          return database.query(
            `SELECT COALESCE(u.plan_id,'free') AS plan,COALESCE(u.operations_suspended,false) AS suspended,COALESCE((to_jsonb(u)->>'email_verified')::boolean,false) AS verified,
              COALESCE(to_jsonb(u)->>'created_at',to_jsonb(u)->>'createdAt') AS "createdAt",to_jsonb(u)->'registration_profile'->>'country' AS country,false AS mfa
             FROM users u WHERE u.account_deleted_at IS NULL`,
          );
        })
      ).rows;
      const planSet = Array.from(new Set(users.map(row => row.plan))).sort();
      const inScope = users.filter(row => (!status || (status === 'suspended') === row.suspended) && (!plan || row.plan === plan));
      const geo = geoScope(req.query);
      const scopedUsers = geo.active ? inScope.filter(row => geo.matches(row.country)) : inScope;
      const stamp = row => (row.createdAt ? new Date(row.createdAt) : null);
      const within = (row, a, b) => {
        const t = stamp(row);
        return Boolean(t) && t >= a && t < b;
      };
      const days = Math.round((end - from) / 86400000);
      const prevFrom = new Date(from.getTime() - days * 86400000);
      const countryMap = new Map();
      const regionMap = new Map();
      let unrecognized = 0;
      const bump = (map, key, seed, row) => {
        const item = map.get(key) || {...seed, users: 0, newInPeriod: 0, previous: 0, verified: 0, mfa: 0, paid: 0};
        item.users += 1;
        if (within(row, from, end)) item.newInPeriod += 1;
        if (within(row, prevFrom, from)) item.previous += 1;
        if (row.verified) item.verified += 1;
        if (row.mfa) item.mfa += 1;
        if (row.plan !== 'free') item.paid += 1;
        map.set(key, item);
      };
      for (const row of inScope) {
        const entry = resolveCountry(row.country);
        if (!entry) {
          unrecognized += 1;
          bump(regionMap, 'OTHER', {code: 'OTHER'}, row);
          continue;
        }
        bump(countryMap, entry.code, {code: entry.code, name: entry.name, region: entry.region, lat: entry.lat, lng: entry.lng}, row);
        bump(regionMap, entry.region, {code: entry.region}, row);
      }
      const value = item => (metric === 'newRegistrations' ? item.newInPeriod : metric === 'verified' ? item.verified : metric === 'plans' ? item.paid : item.users);
      const total = inScope.length;
      const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
      const countries = Array.from(countryMap.values())
        .map(item => ({code: item.code, name: item.name, region: item.region, lat: item.lat, lng: item.lng, users: item.users, value: value(item), share: rate(item.users, total), newInPeriod: item.newInPeriod, verifiedRate: rate(item.verified, item.users), growth: item.previous ? Math.round(((item.newInPeriod - item.previous) / item.previous) * 1000) / 10 : null}))
        .sort((a, b) => b.value - a.value || b.users - a.users);
      const coverageRows = await optionalRows(`SELECT region_code AS code,staffed,hours_weekly AS "hoursWeekly",note FROM operations_region_coverage`);
      const coverageOf = new Map(coverageRows.map(row => [row.code, row]));
      const regions = Array.from(regionMap.values())
        .map(item => ({
          code: item.code,
          name: REGIONS[item.code],
          users: item.users,
          value: value(item),
          share: rate(item.users, total),
          newInPeriod: item.newInPeriod,
          growth: item.previous ? Math.round(((item.newInPeriod - item.previous) / item.previous) * 1000) / 10 : null,
          verifiedRate: rate(item.verified, item.users),
          mfaRate: rate(item.mfa, item.users),
          coverage: coverageOf.get(item.code) ? {staffed: coverageOf.get(item.code).staffed, hoursWeekly: coverageOf.get(item.code).hoursWeekly, note: coverageOf.get(item.code).note} : null,
        }))
        .sort((a, b) => b.value - a.value || b.users - a.users);
      // Registration trend, bucketed in UTC.
      const bucket = date => {
        const d = new Date(date);
        if (granularity === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
        if (granularity === 'week') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
        return d.toISOString().slice(0, 10);
      };
      const trendMap = new Map();
      for (const row of scopedUsers) if (within(row, from, end)) trendMap.set(bucket(stamp(row)), (trendMap.get(bucket(stamp(row))) || 0) + 1);
      const trend = [];
      const step = granularity === 'month' ? null : granularity === 'week' ? 7 : 1;
      for (let cursor = new Date(bucket(from)); cursor < end; cursor = step ? new Date(cursor.getTime() + step * 86400000) : new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
        const key = cursor.toISOString().slice(0, 10);
        trend.push({date: key, registrations: trendMap.get(key) || 0});
        if (trend.length > 400) break;
      }
      const periodNew = scopedUsers.filter(row => within(row, from, end)).length;
      const prevNew = scopedUsers.filter(row => within(row, prevFrom, from)).length;
      const verifiedAll = scopedUsers.filter(row => row.verified).length;
      const mfaAll = scopedUsers.filter(row => row.mfa).length;
      const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
      const lastMonthStart = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1));
      const thisMonth = scopedUsers.filter(row => within(row, monthStart, new Date(Date.now() + 86400000))).length;
      const lastMonth = scopedUsers.filter(row => within(row, lastMonthStart, monthStart)).length;
      const reportRegions = geo.active ? regions.map(region => {
        const members = scopedUsers.filter(row => (resolveCountry(row.country)?.region || 'OTHER') === region.code);
        const current = members.filter(row => within(row, from, end)).length;
        const previous = members.filter(row => within(row, prevFrom, from)).length;
        return {...region, users: members.length, share: rate(members.length, scopedUsers.length),
          newInPeriod: current, growth: previous ? Math.round(((current - previous) / previous) * 1000) / 10 : null,
          verifiedRate: rate(members.filter(row => row.verified).length, members.length),
          mfaRate: rate(members.filter(row => row.mfa).length, members.length)};
      }).filter(region => region.users > 0) : regions;
      const scopedUnrecognized = scopedUsers.filter(row => !resolveCountry(row.country)).length;
      // Rule-based recommendations. These are thresholds over the aggregates, not a learned model.
      const insights = [];
      const label = code => REGIONS[code] || code;
      const growing = reportRegions.filter(r => r.code !== 'OTHER' && r.newInPeriod >= 3 && r.growth !== null && r.growth > 0).sort((a, b) => b.growth - a.growth)[0];
      if (growing) insights.push({type: 'growth', tone: 'good', title: `Strong growth in ${label(growing.code)} (+${growing.growth}%)`, detail: `${growing.newInPeriod} new registrations this period, up from ${Math.round(growing.newInPeriod / (1 + growing.growth / 100))} in the previous period of the same length.`, action: 'Review support coverage', region: growing.code});
      const gap = reportRegions.filter(r => r.code !== 'OTHER' && r.users > 0 && !(r.coverage && r.coverage.staffed)).sort((a, b) => b.users - a.users)[0];
      if (gap) insights.push({type: 'coverage', tone: 'warn', title: `No staffed support recorded for ${label(gap.code)}`, detail: `${gap.users.toLocaleString()} account${gap.users === 1 ? '' : 's'} (${gap.share}% of the total). Record the coverage you have so this stays accurate.`, action: 'Manage coverage', region: gap.code});
      const lowVerify = reportRegions.filter(r => r.code !== 'OTHER' && r.users >= 5 && r.verifiedRate < 80).sort((a, b) => a.verifiedRate - b.verifiedRate)[0];
      if (lowVerify) insights.push({type: 'onboarding', tone: 'info', title: `Onboarding opportunity in ${label(lowVerify.code)}`, detail: `Only ${lowVerify.verifiedRate}% of ${lowVerify.users.toLocaleString()} accounts are email-verified. Consider localized onboarding and a verification reminder.`, action: 'Explore onboarding options', region: lowVerify.code});
      if (scopedUsers.length && rate(mfaAll, scopedUsers.length) < 95) insights.push({type: 'security', tone: 'info', title: `MFA adoption is ${rate(mfaAll, scopedUsers.length)}%`, detail: `${(scopedUsers.length - mfaAll).toLocaleString()} of ${scopedUsers.length.toLocaleString()} accounts have not enabled MFA. Prioritize outreach to them.`, action: 'View security posture'});
      if (scopedUnrecognized) insights.push({type: 'data', tone: 'info', title: `${scopedUnrecognized.toLocaleString()} account${scopedUnrecognized === 1 ? '' : 's'} with an unrecognized country`, detail: 'The country typed at registration could not be matched, so these are counted under Other and not shown on the map.', action: null});
      const result = {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        metric,
        granularity,
        filters: {status, plan, plans: planSet},
        scope: {countryCode: geo.countryCode, regionCode: geo.regionCode},
        summary: {users: scopedUsers.length, thisMonth, lastMonth, monthGrowth: lastMonth ? Math.round(((thisMonth - lastMonth) / lastMonth) * 1000) / 10 : null, countries: geo.active ? new Set(scopedUsers.map(row => resolveCountry(row.country)?.code).filter(Boolean)).size : countries.length, newInPeriod: periodNew, previousNew: prevNew, newGrowth: prevNew ? Math.round(((periodNew - prevNew) / prevNew) * 1000) / 10 : null, verifiedRate: rate(verifiedAll, scopedUsers.length), mfaRate: rate(mfaAll, scopedUsers.length), unrecognized: scopedUnrecognized},
        regions,
        countries,
        trend,
        insights,
        reportRegions,
        regionNames: REGIONS,
      };
      return result;
      };
      // The five resource requests share one short-lived, bounded aggregate snapshot.
      // Authorization runs before this cache; it stores no account identities.
      let result;
      if (resource === 'geo-map') result = await compute();
      else {
        const cached = mapSnapshots.get(key);
        if (cached && cached.expires > Date.now()) result = await cached.promise;
        else {
          if (mapSnapshots.size >= 50) mapSnapshots.delete(mapSnapshots.keys().next().value);
          const promise = compute();
          mapSnapshots.set(key, {promise, expires: Date.now() + 5000});
          try { result = await promise; } catch (error) { mapSnapshots.delete(key); throw error; }
        }
      }
      if (resource === 'countries') return res.json({...result, regions: undefined, trend: undefined, insights: undefined});
      if (resource === 'regions') return res.json({regions: result.regions.map(({coverage, ...region}) => region), scope: result.scope});
      if (resource === 'trends') return res.json({trend: result.trend, granularity: result.granularity, scope: result.scope});
      if (resource === 'insights') return res.json({insights: result.insights, scope: result.scope});
      if (resource === 'support-coverage') return res.json({coverage: result.regions.map(region => ({code: region.code, coverage: region.coverage})), scope: result.scope});
      res.json(result);
    }, true),
  );
  router.put(
    '/operations/geo-coverage/:region',
    ...route(async (req, res) => {
      const region = String(req.params.region || '');
      if (!Object.prototype.hasOwnProperty.call(REGIONS, region) || region === 'OTHER') throw fail('Choose a region from the list.');
      if (typeof req.body?.staffed !== 'boolean') throw fail('Say whether the region has staffed support.');
      const hours = req.body.staffed ? Number(req.body.hoursWeekly) : 0;
      if (!Number.isInteger(hours) || hours < 0 || hours > 168 || (req.body.staffed && hours < 1)) throw fail('Enter weekly staffed hours between 1 and 168.');
      const note = req.body.note ? text(req.body.note, 200, 'note') : null;
      await transaction(async db => {
        await db.query(
          `INSERT INTO operations_region_coverage(region_code,staffed,hours_weekly,note,updated_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(region_code) DO UPDATE SET staffed=EXCLUDED.staffed,hours_weekly=EXCLUDED.hours_weekly,note=EXCLUDED.note,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
          [region, req.body.staffed, hours, note, actor(req)],
        );
        await audit(db, req, 'Regional support coverage changed', region, {staffed: req.body.staffed, hoursWeekly: hours});
      });
      mapSnapshots.clear();
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/tickets/:id',
    ...route(async (req, res) => {
      const ticket = (
        await database.query(
          `SELECT t.id,t.ticket_no AS "no",t.subject,t.message,t.category,t.user_id AS "userId",u.email FROM support_tickets t LEFT JOIN users u ON u.id::text=t.user_id WHERE t.id=$1`,
          [req.params.id],
        )
      ).rows[0];
      if (!ticket) throw fail('Ticket not found.', 404);
      const replies = (
        await database.query(
          `SELECT id,author_name AS "authorName",body,internal,created_at AS "createdAt" FROM operations_ticket_replies WHERE ticket_id=$1 ORDER BY created_at`,
          [req.params.id],
        )
      ).rows;
      const {email, ...rest} = ticket;
      res.json({
        ...rest,
        no: Number(rest.no),
        customer: email ? maskEmail(email) : 'Unknown customer',
        customerEmail: isAdmin(req) ? email : null,
        replies,
      });
    }),
  );
  router.post(
    '/operations/tickets',
    ...route(async (req, res) => {
      const body = req.body || {};
      const subject = text(body.subject, 160, 'subject');
      const message = text(body.message, 2000, 'description');
      const category = text(body.category, 60, 'category');
      const priority = String(body.priority || '').toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH'].includes(priority))
        throw fail('Choose Low, Medium or High priority.');
      const created = await transaction(async db => {
        const customer = (
          await db.query(
            `SELECT id::text AS id FROM users WHERE id::text=$1 AND account_deleted_at IS NULL`,
            [String(body.userId || '')],
          )
        ).rows[0];
        if (!customer) throw fail('Select the customer account.', 404);
        const id = crypto.randomUUID();
        const row = (
          await db.query(
            `INSERT INTO support_tickets(id,user_id,subject,message,priority,status,category) VALUES($1,$2,$3,$4,$5,'OPEN',$6) RETURNING ticket_no`,
            [id, customer.id, subject, message, priority, category],
          )
        ).rows[0];
        await audit(db, req, 'Ticket created', id, {no: row.ticket_no});
        return {id, no: Number(row.ticket_no)};
      });
      res.status(201).json(created);
    }),
  );
  router.patch(
    '/operations/tickets/:id',
    ...route(async (req, res) => {
      const action = req.body?.action;
      await transaction(async db => {
        const ticket = (
          await db.query(
            `SELECT id,ticket_no,UPPER(COALESCE(status,'OPEN')) AS status FROM support_tickets WHERE id=$1 FOR UPDATE`,
            [req.params.id],
          )
        ).rows[0];
        if (!ticket) throw fail('Ticket not found.', 404);
        const resolved = ['RESOLVED', 'CLOSED'].includes(ticket.status);
        if (action === 'assign') {
          const assigneeId = req.body?.assigneeId;
          if (resolved) throw fail('Reopen the ticket before assigning it.', 409);
          if (assigneeId !== null) {
            const agent = (
              await db.query(
                `SELECT id::text AS id FROM users WHERE id::text=$1 AND account_deleted_at IS NULL AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN') AND COALESCE(operations_suspended,false)=false`,
                [String(assigneeId || '')],
              )
            ).rows[0];
            if (!agent) throw fail('Choose a staff member.');
          }
          await db.query(
            `UPDATE support_tickets SET assignee_id=$1,status=CASE WHEN $1::text IS NOT NULL AND UPPER(COALESCE(status,'OPEN'))='OPEN' THEN 'IN_PROGRESS' ELSE status END,updated_at=NOW() WHERE id=$2`,
            [assigneeId, ticket.id],
          );
          await audit(db, req, assigneeId ? 'Ticket assigned' : 'Ticket unassigned', ticket.id, {no: ticket.ticket_no, assigneeId});
        } else if (action === 'escalate') {
          const reason = text(req.body?.reason, 200, 'escalation reason');
          if (resolved) throw fail('Resolved tickets cannot be escalated.', 409);
          await db.query(
            `UPDATE support_tickets SET escalated_at=NOW(),escalated_by=$1,escalation_reason=$2,priority='HIGH',updated_at=NOW() WHERE id=$3`,
            [req.user.full_name || req.user.name || 'Staff', reason, ticket.id],
          );
          await audit(db, req, 'Ticket escalated', ticket.id, {no: ticket.ticket_no, reason});
        } else if (action === 'status') {
          const status = String(req.body?.status || '').toUpperCase();
          if (!['OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED'].includes(status))
            throw fail('Choose Open, In progress, Waiting, Resolved or Closed.');
          await db.query(
            `UPDATE support_tickets SET status=$1,resolved_at=CASE WHEN $1 IN ('RESOLVED','CLOSED') THEN NOW() ELSE NULL END,
              updated_at=NOW() WHERE id=$2`,
            [status, ticket.id],
          );
          await audit(db, req, 'Ticket status changed', ticket.id, {no: ticket.ticket_no, status});
        } else throw fail('Choose a valid ticket action.');
      });
      res.json({ok: true});
    }),
  );
  router.post(
    '/operations/tickets/:id/replies',
    ...route(async (req, res) => {
      const body = text(req.body?.body, 4000, 'reply');
      const internal = req.body?.internal === true;
      const replyId = await transaction(async db => {
        const ticket = (
          await db.query(
            `SELECT id,ticket_no,UPPER(COALESCE(status,'OPEN')) AS status FROM support_tickets WHERE id=$1 FOR UPDATE`,
            [req.params.id],
          )
        ).rows[0];
        if (!ticket) throw fail('Ticket not found.', 404);
        const id = crypto.randomUUID();
        await db.query(
          `INSERT INTO operations_ticket_replies(id,ticket_id,author_id,author_name,body,internal) VALUES($1,$2,$3,$4,$5,$6)`,
          [id, ticket.id, actor(req), req.user.full_name || req.user.name || 'Staff', body, internal],
        );
        // A customer-visible reply is the first response; internal notes are not.
        await db.query(
          `UPDATE support_tickets SET updated_at=NOW(),
             first_response_at=CASE WHEN $1 THEN first_response_at ELSE COALESCE(first_response_at,NOW()) END,
             status=CASE WHEN NOT $1 AND UPPER(COALESCE(status,'OPEN'))='OPEN' THEN 'IN_PROGRESS' ELSE status END WHERE id=$2`,
          [internal, ticket.id],
        );
        await audit(db, req, internal ? 'Internal note added' : 'Ticket reply sent', ticket.id, {no: ticket.ticket_no});
        return id;
      });
      res.status(201).json({id: replyId});
    }),
  );
  // Merges every audit source into one normalised feed. Sources that do not exist yet are skipped.
  const loadAuditEvents = async (days, scopedDatabase = database) => {
    const optional = async (text, params = []) => {
      try {
        return (await scopedDatabase.query(text, params)).rows;
      } catch (error) {
        if (['42P01', '42703'].includes(error.code)) return [];
        throw error;
      }
    };
    const [ops, files, devices, mobile, documents] = await Promise.all([
      optional(
        `SELECT a.id,a.actor_id AS "actorId",a.actor_name AS "actorName",a.action,a.target,a.detail,a.created_at AS time,u.email
         FROM operations_audit a LEFT JOIN users u ON u.id::text=a.actor_id
         WHERE a.created_at>=NOW()-make_interval(days => $1::int) ORDER BY a.created_at DESC LIMIT 5000`,
        [days],
      ),
      optional(
        `SELECT l.id,l."actorName",l.action,l.result,l."ipAddress" AS ip,l.device,l.metadata,l."createdAt" AS time,l."userId",f.name AS "fileName",u.email
         FROM "FileActivityLog" l LEFT JOIN "SecureFile" f ON f.id=l."fileId" LEFT JOIN users u ON u.id::text=l."userId"
         WHERE l."createdAt">=NOW()-make_interval(days => $1::int) ORDER BY l."createdAt" DESC LIMIT 5000`,
        [days],
      ),
      optional(
        `SELECT a.id::text AS id,a.action,UPPER(a.severity) AS severity,a."ipAddress" AS ip,a."userAgent" AS ua,a.metadata,a."createdAt" AS time,COALESCE(u.full_name,u.name) AS "actorName",u.email,d.name AS device
         FROM device_audit_logs a LEFT JOIN users u ON u.id::text=a."userId"::text LEFT JOIN devices d ON d.id=a."deviceId"
         WHERE a."createdAt">=NOW()-make_interval(days => $1::int) AND a.action NOT ILIKE '%HEARTBEAT%' ORDER BY a."createdAt" DESC LIMIT 5000`,
        [days],
      ),
      optional(
        `SELECT m.id::text AS id,m.action,m.metadata_json AS metadata,m.occurred_at AS time,COALESCE(u.full_name,u.name) AS "actorName",u.email
         FROM mobile_audit_events m LEFT JOIN users u ON u.id::text=m.user_id
         WHERE m.occurred_at>=NOW()-make_interval(days => $1::int) AND m.action NOT ILIKE '%HEARTBEAT%' ORDER BY m.occurred_at DESC LIMIT 5000`,
        [days],
      ),
      optional(
        `SELECT d.id::text AS id,d.action,d.details,d."createdAt" AS time,COALESCE(u.full_name,u.name) AS "actorName",u.email
         FROM ownership_document_audit d LEFT JOIN users u ON u.id::text=d."userId"::text
         WHERE d."createdAt">=NOW()-make_interval(days => $1::int) ORDER BY d."createdAt" DESC LIMIT 5000`,
        [days],
      ),
    ]);
    const pretty = action => {
      const text = String(action || '').toLowerCase().replace(/_/g, ' ').trim();
      return text.charAt(0).toUpperCase() + text.slice(1);
    };
    const clientOf = ua => {
      const text = String(ua || '');
      if (!text) return null;
      if (/okhttp/i.test(text)) return 'Android app';
      if (/Expo|CFNetwork|Darwin/i.test(text)) return 'iOS app';
      const browser = /Edg\//.test(text) ? 'Edge' : /Chrome\//.test(text) ? 'Chrome' : /Firefox\//.test(text) ? 'Firefox' : /Safari\//.test(text) ? 'Safari' : '';
      return browser || text.slice(0, 30);
    };
    const events = [];
    for (const row of ops) {
      const action = row.action;
      const type = /policy|approved|rejected/i.test(action)
        ? 'Policy change'
        : /invoice|refund/i.test(action)
        ? 'Billing'
        : /ticket|case/i.test(action)
        ? 'Support'
        : /security alert|session/i.test(action)
        ? 'Security'
        : 'Admin action';
      events.push({
        id: `admin:${row.id}`,
        time: row.time,
        actor: {name: row.actorName, email: row.email || null},
        action: pretty(action),
        type,
        target: row.target || null,
        source: 'Admin console',
        ip: null,
        result: 'Success',
        severity:
          type === 'Policy change' || /quarantin|revoked|void|escalat|suspend|refund approved|marked untrusted/i.test(action)
            ? 'Warning'
            : 'Info',
        detail: row.detail || {},
      });
    }
    for (const row of files) {
      const failed = !/^success/i.test(String(row.result || 'SUCCESS'));
      events.push({
        id: `file:${row.id}`,
        time: row.time,
        actor: {name: row.actorName, email: row.email || null},
        action: pretty(row.action),
        type: 'File activity',
        target: row.fileName || null,
        source: row.device || 'File service',
        ip: row.ip || null,
        result: failed ? 'Failed' : 'Success',
        severity: failed ? 'Warning' : /deleted|revoked/i.test(row.action) ? 'Warning' : 'Info',
        detail: row.metadata || {},
      });
    }
    for (const row of devices) {
      const failed = /fail|denied|reject|tamper/i.test(row.action) || ['ERROR', 'CRITICAL'].includes(row.severity);
      events.push({
        id: `device:${row.id}`,
        time: row.time,
        actor: {name: row.actorName || 'System', email: row.email || null},
        action: pretty(row.action),
        type: /mfa|login|password|auth|session|token/i.test(row.action) ? 'Security' : 'Device activity',
        target: row.device || null,
        source: clientOf(row.ua) || 'Device service',
        ip: row.ip || null,
        result: failed ? 'Failed' : 'Success',
        severity: ['ERROR', 'CRITICAL'].includes(row.severity) ? 'Critical' : row.severity === 'WARNING' ? 'Warning' : 'Info',
        detail: row.metadata || {},
      });
    }
    for (const row of mobile) {
      events.push({
        id: `mobile:${row.id}`,
        time: row.time,
        actor: {name: row.actorName || 'Unknown', email: row.email || null},
        action: pretty(row.action),
        type: 'Mobile app',
        target: null,
        source: 'Mobile app',
        ip: null,
        result: 'Success',
        severity: 'Info',
        detail: row.metadata || {},
      });
    }
    for (const row of documents) {
      events.push({
        id: `document:${row.id}`,
        time: row.time,
        actor: {name: row.actorName || 'Unknown', email: row.email || null},
        action: pretty(row.action),
        type: 'Ownership documents',
        target: null,
        source: 'Document service',
        ip: null,
        result: /fail|reject/i.test(row.action) ? 'Failed' : 'Success',
        severity: 'Info',
        detail: row.details || {},
      });
    }
    return events.sort((a, b) => new Date(b.time) - new Date(a.time));
  };
  const AUDIT_FILTER_KEYS = ['days', 'actor', 'type', 'result', 'severity', 'q'];
  const cleanAuditFilters = input => {
    const filters = {};
    for (const key of AUDIT_FILTER_KEYS) {
      const value = input?.[key];
      if (value === undefined || value === null || value === '') continue;
      if (key === 'days') {
        if (![1, 7, 30, 90].includes(Number(value))) throw fail('Choose a valid date range.');
        filters.days = Number(value);
      } else if (typeof value !== 'string' || value.length > 120) throw fail('A filter value is invalid.');
      else filters[key] = value;
    }
    return filters;
  };
  const matchesAudit = (event, filters, sinceMs) => {
    if (new Date(event.time).getTime() < sinceMs) return false;
    if (filters.actor && event.actor.name !== filters.actor && event.actor.email !== filters.actor) return false;
    if (filters.type && event.type !== filters.type) return false;
    if (filters.result && event.result !== filters.result) return false;
    if (filters.severity && !filters.severity.split(',').includes(event.severity)) return false;
    if (filters.q) {
      const term = filters.q.toLowerCase();
      const haystack = `${event.actor.name || ''} ${event.actor.email || ''} ${event.action} ${event.target || ''} ${event.ip || ''}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  };
  router.get(
    '/operations/audit-logs',
    ...route(async (req, res) => {
      const filters = cleanAuditFilters(req.query);
      const days = filters.days || 7;
      const size = [10, 25, 50, 100].includes(Number(req.query.size)) ? Number(req.query.size) : 10;
      const page = Math.max(0, Math.min(10000, Number(req.query.page) || 0));
      const events = await loadAuditEvents(Math.max(days, 2), await geographyDatabase(database, geoScope(req.query)));
      const now = Date.now();
      const DAY = 24 * 3600 * 1000;
      const inRange = events.filter(event => matchesAudit(event, filters, now - days * DAY));
      const flagged = event => event.severity !== 'Info' || event.result === 'Failed';
      const within = (list, from, to) => list.filter(event => new Date(event.time).getTime() >= from && new Date(event.time).getTime() < to);
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      const last24 = within(events, now - DAY, now + 1);
      const prev24 = within(events, now - 2 * DAY, now - DAY);
      const count = (list, test) => list.filter(test).length;
      const kpi = test => ({value: count(last24, test), change: change(count(last24, test), count(prev24, test))});
      const series = [];
      for (let i = days - 1; i >= 0; i -= 1) {
        const day = new Date(now - i * DAY).toISOString().slice(0, 10);
        const list = inRange.filter(event => new Date(event.time).toISOString().slice(0, 10) === day);
        series.push({
          day,
          total: list.length,
          admin: count(list, event => event.source === 'Admin console'),
          policy: count(list, event => event.type === 'Policy change'),
          flagged: count(list, flagged),
        });
      }
      const actors = new Map();
      events.forEach(event => {
        const key = event.actor.email || event.actor.name;
        if (key && !actors.has(key)) actors.set(key, event.actor.name || key);
      });
      const saved = (
        await database.query(
          `SELECT id,name,filters,alert,created_at AS "createdAt" FROM operations_saved_searches WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 30`,
          [actor(req)],
        )
      ).rows.map(row => ({
        ...row,
        matches24h: row.alert
          ? events.filter(event => matchesAudit(event, {...row.filters, days: 1}, now - DAY)).length
          : null,
      }));
      res.json({
        total: inRange.length,
        page,
        size,
        events: inRange.slice(page * size, page * size + size),
        kpis: {
          eventsToday: kpi(() => true),
          adminActions: kpi(event => event.source === 'Admin console'),
          policyChanges: kpi(event => event.type === 'Policy change'),
          flagged: kpi(flagged),
        },
        series,
        actors: Array.from(actors, ([value, label]) => ({value, label})).slice(0, 100),
        types: Array.from(new Set(events.map(event => event.type))).sort(),
        saved,
      });
    }, true),
  );
  router.post(
    '/operations/audit-saved',
    ...route(async (req, res) => {
      const name = text(req.body?.name, 80, 'name');
      const filters = cleanAuditFilters(req.body?.filters || {});
      const isAlert = req.body?.alert === true;
      const created = await transaction(async db => {
        const count = (await db.query('SELECT count(*)::int AS n FROM operations_saved_searches WHERE owner_id=$1', [actor(req)])).rows[0].n;
        if (count >= 30) throw fail('You can keep up to 30 saved searches and alerts.', 409);
        const id = crypto.randomUUID();
        await db.query(
          'INSERT INTO operations_saved_searches(id,owner_id,name,filters,alert) VALUES($1,$2,$3,$4,$5)',
          [id, actor(req), name, JSON.stringify(filters), isAlert],
        );
        if (isAlert) await audit(db, req, 'Audit alert rule created', id, {name});
        return id;
      });
      res.status(201).json({id: created});
    }, true),
  );
  router.delete(
    '/operations/audit-saved/:id',
    ...route(async (req, res) => {
      const result = await database.query(
        'DELETE FROM operations_saved_searches WHERE id=$1 AND owner_id=$2 RETURNING id',
        [req.params.id, actor(req)],
      );
      if (!result.rows.length) throw fail('Saved search not found.', 404);
      res.json({ok: true});
    }, true),
  );
  // ---- Integrations ----
  const ensureSigningSecret = async db => {
    await db.query(
      `INSERT INTO operations_settings(key,value,updated_by) VALUES('webhook_signing',$1,'system') ON CONFLICT(key) DO NOTHING`,
      [JSON.stringify({secret: `whsec_${crypto.randomBytes(24).toString('hex')}`, rotatedAt: new Date().toISOString()})],
    );
    return (
      await db.query(`SELECT value FROM operations_settings WHERE key='webhook_signing'`)
    ).rows[0].value;
  };
  const maskSecret = secret => `${secret.slice(0, 6)}${'•'.repeat(24)}${secret.slice(-4)}`;
  const maskEndpoint = url => {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname.length > 12 ? `${parsed.pathname.slice(0, 10)}…` : parsed.pathname;
      return `${parsed.protocol}//${parsed.hostname}${path === '/' ? '' : path}`;
    } catch {
      return 'Invalid endpoint';
    }
  };
  // Records one delivery attempt and returns whether it succeeded.
  const sendWebhookEvent = async (webhook, eventId, type, attempt, secret) => {
    const body = JSON.stringify({
      id: eventId,
      type,
      created: new Date().toISOString(),
      data: {message: 'Test event from the iSaveCloud admin console.'},
    });
    const outcome = await deliverEvent(webhook.payload.url, body, secret);
    await database.query(
      `INSERT INTO operations_webhook_deliveries(id,webhook_id,event_id,event,status,http_status,error,attempt) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [crypto.randomUUID(), webhook.id, eventId, type, outcome.ok ? 'SUCCESS' : 'FAILED', outcome.status, outcome.error, attempt],
    );
    return outcome;
  };
  const SERVICE_CATALOG = [
    {
      key: 'billing',
      name: 'RevenueCat Billing',
      purpose: 'Subscription and payment events from the app stores',
      required: ['REVENUECAT_SECRET_KEY', 'REVENUECAT_WEBHOOK_AUTH_TOKEN', 'REVENUECAT_WEBHOOK_HMAC_SECRET'],
    },
    {
      key: 'email',
      name: 'Resend Email',
      purpose: 'Password recovery and verification emails',
      required: ['RESEND_API_KEY', 'PASSWORD_RESET_FROM', 'PUBLIC_WEB_URL'],
    },
    {
      key: 'storage',
      name: 'Object Storage',
      purpose: 'Encrypted device backups and restores',
      required: ['OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_ACCESS_KEY', 'OBJECT_STORAGE_SECRET_KEY'],
    },
    {
      key: 'ocr',
      name: 'OpenAI Receipt OCR',
      purpose: 'Reads purchase receipts for ownership proof',
      required: ['OPENAI_API_KEY'],
    },
    {
      key: 'passkeys',
      name: 'Passkeys (WebAuthn)',
      purpose: 'Passwordless sign-in and step-up verification',
      required: ['WEBAUTHN_RP_ID', 'WEBAUTHN_ORIGIN'],
    },
  ];
  router.get(
    '/operations/integrations-overview',
    ...route(async (req, res) => {
      const optional = async (text, params = []) => {
        try {
          return (await database.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return [];
          throw error;
        }
      };
      const signing = await ensureSigningSecret(database);
      const [hooks, deliveries, lastBilling, lastBackup, audit] = await Promise.all([
        optional(
          `SELECT id,payload,created_at AS "createdAt" FROM operations_records WHERE kind='webhook' ORDER BY created_at DESC LIMIT 100`,
        ),
        optional(
          `SELECT id,webhook_id AS "webhookId",event_id AS "eventId",event,status,http_status AS "httpStatus",error,attempt,created_at AS "createdAt" FROM operations_webhook_deliveries WHERE created_at>NOW()-INTERVAL '48 hours' ORDER BY created_at DESC LIMIT 5000`,
        ),
        optional(`SELECT max(updated_at) AS at FROM subscriptions WHERE provider='revenuecat'`),
        optional(`SELECT max("createdAt") AS at FROM device_backups`),
        optional(
          `SELECT id,actor_name AS actor,action,target,created_at AS time FROM operations_audit WHERE action ILIKE '%webhook%' OR action ILIKE '%integration%' ORDER BY created_at DESC LIMIT 20`,
        ),
      ]);
      const now = Date.now();
      const HOUR = 3600 * 1000;
      const lastActivity = {billing: lastBilling[0]?.at || null, storage: lastBackup[0]?.at || null};
      const services = SERVICE_CATALOG.map(service => {
        const present = service.required.filter(name => Boolean(process.env[name]));
        return {
          key: service.key,
          name: service.name,
          purpose: service.purpose,
          status:
            present.length === service.required.length
              ? 'Connected'
              : present.length
              ? 'Needs Attention'
              : 'Not configured',
          settings: service.required.map(name => ({name, set: Boolean(process.env[name])})),
          lastActivity: lastActivity[service.key] || null,
        };
      });
      const byHook = new Map();
      deliveries.forEach(delivery => {
        if (!byHook.has(delivery.webhookId)) byHook.set(delivery.webhookId, delivery);
      });
      const hookNames = new Map(hooks.map(hook => [hook.id, hook.payload?.name || 'Webhook']));
      const webhooks = hooks.map(hook => {
        const last = byHook.get(hook.id);
        return {
          id: hook.id,
          name: hook.payload?.name || 'Webhook',
          endpoint: maskEndpoint(hook.payload?.url),
          createdAt: hook.createdAt,
          status: !last ? 'Not tested' : last.status === 'SUCCESS' ? 'Connected' : 'Needs Attention',
          lastDeliveryAt: last?.createdAt || null,
          lastError: last?.status === 'FAILED' ? last.error : null,
        };
      });
      const last24 = deliveries.filter(delivery => now - new Date(delivery.createdAt).getTime() < 24 * HOUR);
      const prev24 = deliveries.filter(delivery => {
        const age = now - new Date(delivery.createdAt).getTime();
        return age >= 24 * HOUR && age < 48 * HOUR;
      });
      const series = [];
      for (let i = 23; i >= 0; i -= 1) {
        const start = new Date(Math.floor((now - i * HOUR) / HOUR) * HOUR);
        const list = last24.filter(delivery => {
          const at = new Date(delivery.createdAt).getTime();
          return at >= start.getTime() && at < start.getTime() + HOUR;
        });
        series.push({
          hour: start.toISOString(),
          success: list.filter(delivery => delivery.status === 'SUCCESS' && delivery.attempt === 1).length,
          failed: list.filter(delivery => delivery.status === 'FAILED').length,
          retried: list.filter(delivery => delivery.status === 'SUCCESS' && delivery.attempt > 1).length,
        });
      }
      // A failed event stays in the queue until a later attempt of the same event succeeds.
      const succeeded = new Set(deliveries.filter(delivery => delivery.status === 'SUCCESS').map(delivery => delivery.eventId));
      const seen = new Set();
      const failedQueue = [];
      deliveries.forEach(delivery => {
        if (delivery.status !== 'FAILED' || succeeded.has(delivery.eventId) || seen.has(delivery.eventId)) return;
        seen.add(delivery.eventId);
        failedQueue.push({
          id: delivery.id,
          webhookId: delivery.webhookId,
          event: delivery.event,
          endpoint: hookNames.get(delivery.webhookId) || 'Removed endpoint',
          retries: delivery.attempt,
          lastAttempt: delivery.createdAt,
          error: delivery.error,
          canRetry: hookNames.has(delivery.webhookId),
        });
      });
      const successCount = last24.filter(delivery => delivery.status === 'SUCCESS').length;
      const activity = [
        ...deliveries.slice(0, 15).map(delivery => ({
          id: `delivery:${delivery.id}`,
          time: delivery.createdAt,
          integration: hookNames.get(delivery.webhookId) || 'Removed endpoint',
          event: delivery.event,
          status: delivery.status === 'SUCCESS' ? 'Success' : 'Failed',
          details: delivery.status === 'SUCCESS' ? `Delivered (HTTP ${delivery.httpStatus})` : delivery.error || 'Delivery failed',
        })),
        ...audit.map(entry => ({
          id: `audit:${entry.id}`,
          time: entry.time,
          integration: 'Webhooks',
          event: entry.action,
          status: 'Success',
          details: `By ${entry.actor}`,
        })),
        ...(lastActivity.billing
          ? [{id: 'billing', time: lastActivity.billing, integration: 'RevenueCat Billing', event: 'Subscription updated', status: 'Success', details: 'Most recent subscription change received'}]
          : []),
      ]
        .sort((a, b) => new Date(b.time) - new Date(a.time))
        .slice(0, 12);
      const connectedServices = services.filter(service => service.status === 'Connected').length;
      const attentionServices = services.filter(service => service.status === 'Needs Attention').length;
      const attentionHooks = webhooks.filter(hook => hook.status === 'Needs Attention').length;
      const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      res.json({
        kpis: {
          connected: connectedServices + webhooks.length,
          healthy: connectedServices + webhooks.length - attentionHooks,
          attention: attentionServices + attentionHooks,
          eventsToday: last24.length,
          eventsChange: change(last24.length, prev24.length),
        },
        services,
        webhooks,
        delivery: {
          total: last24.length,
          successRate: last24.length ? (successCount / last24.length) * 100 : null,
          series,
        },
        failedQueue: failedQueue.slice(0, 10),
        activity,
        signing: {masked: maskSecret(signing.secret), rotatedAt: signing.rotatedAt},
      });
    }, true),
  );
  router.post(
    '/operations/webhooks/:id/test',
    ...route(async (req, res) => {
      const hook = (
        await database.query(`SELECT id,payload FROM operations_records WHERE id=$1 AND kind='webhook'`, [req.params.id])
      ).rows[0];
      if (!hook) throw fail('Integration not found.', 404);
      const signing = await ensureSigningSecret(database);
      const outcome = await sendWebhookEvent(hook, crypto.randomUUID(), 'test.ping', 1, signing.secret);
      await transaction(db => audit(db, req, 'Webhook test sent', hook.id, {ok: outcome.ok, status: outcome.status}));
      res.json({ok: outcome.ok, status: outcome.status, error: outcome.error});
    }, true),
  );
  router.post(
    '/operations/deliveries/:id/retry',
    ...route(async (req, res) => {
      const delivery = (
        await database.query(
          `SELECT id,webhook_id AS "webhookId",event_id AS "eventId",event,status,attempt FROM operations_webhook_deliveries WHERE id=$1`,
          [req.params.id],
        )
      ).rows[0];
      if (!delivery) throw fail('Delivery not found.', 404);
      const later = (
        await database.query(
          `SELECT 1 FROM operations_webhook_deliveries WHERE event_id=$1 AND (status='SUCCESS' OR created_at>(SELECT created_at FROM operations_webhook_deliveries WHERE id=$2))`,
          [delivery.eventId, delivery.id],
        )
      ).rows[0];
      if (delivery.status !== 'FAILED' || later) throw fail('This event has already been retried or delivered.', 409);
      const hook = (
        await database.query(`SELECT id,payload FROM operations_records WHERE id=$1 AND kind='webhook'`, [delivery.webhookId])
      ).rows[0];
      if (!hook) throw fail('The endpoint was removed.', 404);
      const signing = await ensureSigningSecret(database);
      const outcome = await sendWebhookEvent(hook, delivery.eventId, delivery.event, delivery.attempt + 1, signing.secret);
      await transaction(db => audit(db, req, 'Webhook delivery retried', delivery.id, {ok: outcome.ok}));
      res.json({ok: outcome.ok, status: outcome.status, error: outcome.error});
    }, true),
  );
  router.post(
    '/operations/webhook-secret/rotate',
    ...route(async (req, res) => {
      if (req.body?.confirm !== true) throw fail('Confirm the rotation to continue.');
      await ensureSigningSecret(database);
      const next = {secret: `whsec_${crypto.randomBytes(24).toString('hex')}`, rotatedAt: new Date().toISOString()};
      await transaction(async db => {
        await db.query(`UPDATE operations_settings SET value=$1,updated_by=$2,updated_at=NOW() WHERE key='webhook_signing'`, [JSON.stringify(next), actor(req)]);
        await audit(db, req, 'Webhook signing secret rotated', 'webhook_signing');
      });
      // The new secret is shown once, here only.
      res.json({secret: next.secret, rotatedAt: next.rotatedAt});
    }, true),
  );
  // ---- System settings ----
  const loadSystemSettings = async db => {
    const stored = (await db.query(`SELECT value FROM operations_settings WHERE key='system_settings'`)).rows[0]?.value || {};
    const merge = key => ({...SYSTEM_SETTINGS_DEFAULTS[key], ...stored[key]});
    return {
      general: merge('general'),
      access: merge('access'),
      notifications: merge('notifications'),
      retention: merge('retention'),
    };
  };
  router.get(
    '/operations/settings-overview',
    ...route(async (req, res) => {
      const optional = async (text, params = []) => {
        try {
          return (await database.query(text, params)).rows;
        } catch (error) {
          if (['42P01', '42703'].includes(error.code)) return [];
          throw error;
        }
      };
      const started = Date.now();
      let databaseOk = true;
      try {
        await database.query('SELECT 1');
      } catch {
        databaseOk = false;
      }
      const dbMs = Date.now() - started;
      const system = await loadSystemSettings(database);
      const [policyRow, sessionRow, filesRow, storageRow, backup, changes, pending] = await Promise.all([
        optional(`SELECT value FROM operations_settings WHERE key='policies'`),
        optional(`SELECT value FROM operations_settings WHERE key='session_policy'`),
        optional(`SELECT value FROM operations_settings WHERE key='files_policy'`),
        optional(`SELECT value FROM operations_settings WHERE key='storage_policy'`),
        optional(
          `SELECT status,COALESCE("completedAt","createdAt") AS at FROM device_backups ORDER BY COALESCE("completedAt","createdAt") DESC LIMIT 1`,
        ),
        optional(
          `SELECT id,actor_name AS actor,action,target,detail,created_at AS time FROM operations_audit
           WHERE action IN ('System settings changed','Policies updated','Request approved','Request rejected','policy_change created') ORDER BY created_at DESC LIMIT 8`,
        ),
        optional(
          `SELECT id,owner_id AS "ownerId",owner_name AS "requestedBy",payload,created_at AS "createdAt" FROM operations_records WHERE kind='policy_change' AND status='PENDING' AND payload->>'scope' IN ('session','files','storage') ORDER BY created_at DESC LIMIT 10`,
        ),
      ]);
      const policies = {...defaults, ...policyRow[0]?.value};
      const storageConfigured = ['OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_ACCESS_KEY', 'OBJECT_STORAGE_SECRET_KEY'].every(name => Boolean(process.env[name]));
      res.json({
        system,
        policies: {maintenance: policies.maintenance, uploadsEnabled: policies.uploadsEnabled, sharingEnabled: policies.sharingEnabled, retentionDays: policies.retentionDays},
        approved: {
          idleTimeoutMinutes: {...SESSION_POLICY_DEFAULTS, ...sessionRow[0]?.value}.idleTimeoutMinutes,
          linkExpiryDays: {...FILES_POLICY_DEFAULTS, ...filesRow[0]?.value}.linkExpiryDays,
          deletedRetentionDays: {...STORAGE_POLICY_DEFAULTS, ...storageRow[0]?.value}.deletedRetentionDays,
        },
        status: {
          environment: process.env.NODE_ENV === 'production' ? 'Production' : 'Development',
          release: require('../../package.json').version,
          database: {ok: databaseOk, responseMs: dbMs},
          storage: {configured: storageConfigured},
          backup: backup[0] ? {status: backup[0].status, at: backup[0].at} : null,
        },
        changes: changes.map(row => ({id: row.id, actor: row.actor, action: row.action, target: row.target, detail: row.detail, time: row.time})),
        pending,
        options: {timezones: TIMEZONES, languages: LANGUAGES},
      });
    }, true),
  );
  router.patch(
    '/operations/system-settings',
    ...route(async (req, res) => {
      const input = req.body?.changes || {};
      const next = {};
      const has = (group, key) => Object.prototype.hasOwnProperty.call(input[group] || {}, key);
      const take = (group, key, value) => {
        next[group] = {...(next[group] || {}), [key]: value};
      };
      if (has('general', 'orgName')) {
        take('general', 'orgName', text(input.general.orgName, 80, 'organization name'));
      }
      if (has('general', 'supportEmail')) {
        const email = text(input.general.supportEmail, 254, 'support email').toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid support email address.');
        take('general', 'supportEmail', email);
      }
      if (has('general', 'timezone')) {
        if (!TIMEZONES.some(zone => zone.value === input.general.timezone)) throw fail('Choose a time zone from the list.');
        take('general', 'timezone', input.general.timezone);
      }
      if (has('general', 'language')) {
        if (!LANGUAGES.some(language => language.value === input.general.language)) throw fail('Choose a language from the list.');
        take('general', 'language', input.general.language);
      }
      if (has('access', 'mfaRequirement')) {
        if (!['optional', 'admins', 'all'].includes(input.access.mfaRequirement)) throw fail('Choose an MFA requirement.');
        take('access', 'mfaRequirement', input.access.mfaRequirement);
      }
      for (const key of ['systemUpdates', 'securityAlerts', 'weeklyReports']) {
        if (has('notifications', key)) {
          if (typeof input.notifications[key] !== 'boolean') throw fail('Set each notification to on or off.');
          take('notifications', key, input.notifications[key]);
        }
      }
      if (has('retention', 'backupDays')) {
        if (![7, 14, 30, 60, 90, 365].includes(input.retention.backupDays)) throw fail('Choose a backup retention period from the list.');
        take('retention', 'backupDays', input.retention.backupDays);
      }
      if (!Object.keys(next).length) throw fail('Choose at least one setting to change.');
      await transaction(async db => {
        const before = await loadSystemSettings(db);
        const merged = {
          general: {...before.general, ...next.general},
          access: {...before.access, ...next.access},
          notifications: {...before.notifications, ...next.notifications},
          retention: {...before.retention, ...next.retention},
        };
        await db.query(
          `INSERT INTO operations_settings(key,value,updated_by) VALUES('system_settings',$1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
          [JSON.stringify(merged), actor(req)],
        );
        const changed = [];
        for (const [group, values] of Object.entries(next))
          for (const [key, value] of Object.entries(values))
            if (before[group][key] !== value) changed.push({setting: `${group}.${key}`, from: before[group][key], to: value});
        await audit(db, req, 'System settings changed', 'system_settings', {changes: changed});
      });
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/plans',
    ...route(async (_req, res) => {
      const result = await database.query(
        `SELECT id,tier,COALESCE(to_jsonb(p)->>'name',id) AS name FROM plans p ORDER BY id`,
      );
      res.json({plans: result.rows});
    }),
  );
  router.get(
    '/operations/files',
    ...route(async (_req, res) => {
      const result = await database.query(
        'SELECT id,name,folder,"sizeBytes",status,shared,"createdAt" FROM "SecureFile" ORDER BY "createdAt" DESC LIMIT 100',
      );
      res.json({files: result.rows});
    }, true),
  );
  router.get(
    '/operations/sessions',
    ...route(async (_req, res) => {
      const rows = (
        await database.query(
          `SELECT s.id,COALESCE(u.full_name,u.name,'Account') AS account,s.created_at,s.last_used_at,s.expires_at FROM auth_sessions s JOIN users u ON u.id::text=s."userId"::text WHERE s.revoked_at IS NULL AND s.expires_at>NOW() ORDER BY s.last_used_at DESC NULLS LAST LIMIT 100`,
        )
      ).rows;
      res.json({sessions: rows});
    }, true),
  );
  router.delete(
    '/operations/sessions/:id',
    ...route(async (req, res) => {
      if (req.params.id === req.auth?.sessionId)
        throw fail('Use Sign out to end your current session.', 409);
      await transaction(async db => {
        const result = await db.query(
          'UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1 AND revoked_at IS NULL RETURNING id',
          [req.params.id],
        );
        if (!result.rows.length)
          throw fail('Session not found or already revoked.', 404);
        await audit(db, req, 'Session revoked', req.params.id);
      });
      res.json({ok: true});
    }, true),
  );
  router.put(
    '/operations/policies',
    ...route(async (req, res) => {
      const value = req.body || {};
      for (const key of ['maintenance', 'uploadsEnabled', 'sharingEnabled'])
        if (typeof value[key] !== 'boolean')
          throw fail('All policy switches must be set.');
      if (
        !Number.isInteger(value.retentionDays) ||
        value.retentionDays < 1 ||
        value.retentionDays > 3650
      )
        throw fail('Retention must be 1–3650 days.');
      const policies = {
        maintenance: value.maintenance,
        uploadsEnabled: value.uploadsEnabled,
        sharingEnabled: value.sharingEnabled,
        retentionDays: value.retentionDays,
      };
      await transaction(async db => {
        await db.query(
          `INSERT INTO operations_settings(key,value,updated_by) VALUES('policies',$1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
          [JSON.stringify(policies), actor(req)],
        );
        await audit(db, req, 'Policies updated', 'policies', policies);
      });
      res.json({policies});
    }, true),
  );
  router.get(
    '/operations/retention-preview',
    ...route(async (_req, res) => {
      const settings = await database.query(
        `SELECT value FROM operations_settings WHERE key='policies'`,
      );
      const days =
        settings.rows[0]?.value?.retentionDays || defaults.retentionDays;
      const result = await database.query(
        `SELECT count(*)::int AS count,COALESCE(sum("sizeBytes"),0)::text AS bytes FROM "SecureFile" WHERE status='ACTIVE' AND "createdAt"<NOW()-($1 * INTERVAL '1 day')`,
        [days],
      );
      res.json({days, ...result.rows[0], automaticDeletion: false});
    }, true),
  );
  router.get(
    '/operations/cases',
    ...route(async (req, res) => {
      const result = await database.query(
        `SELECT t.id,t.ticket_no AS no,t.subject,t.status,t.message,COALESCE(to_jsonb(t)->>'priority','UNASSIGNED') AS priority,t.updated_at AS time,u.email FROM support_tickets t LEFT JOIN users u ON u.id::text=COALESCE(to_jsonb(t)->>'user_id',to_jsonb(t)->>'userId') WHERE ($1='' OR t.id=$1) ORDER BY t.updated_at DESC LIMIT 100`,
        [String(req.query.id || '').slice(0, 150)],
      );
      res.json({
        cases: result.rows.map(({email, ...row}) => ({
          ...row,
          customer: maskEmail(email),
        })),
      });
    }),
  );
  router.patch(
    '/operations/cases/:id',
    ...route(async (req, res) => {
      const status = String(req.body?.status || '').toUpperCase();
      if (!STATUSES.includes(status)) throw fail('Select a valid case status.');
      await transaction(async db => {
        const result = await db.query(
          'UPDATE support_tickets SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING id',
          [status, req.params.id],
        );
        if (!result.rows.length) throw fail('Case not found.', 404);
        await audit(db, req, 'Case status updated', req.params.id, {status});
      });
      res.json({ok: true});
    }),
  );
  router.post(
    '/operations/records',
    ...route(async (req, res) => {
      const {kind} = req.body || {};
      const input = req.body?.payload || {};
      let payload;
      if (['draft', 'message_review'].includes(kind))
        payload = {
          subject: text(input.subject, 160, 'subject'),
          message: text(input.message, 500, 'message'),
        };
      else if (kind === 'handoff')
        payload = {
          title: text(input.title, 120, 'title'),
          note: text(input.note, 2000, 'handoff note'),
        };
      else if (kind === 'review') {
        if (
          !['quota', 'restore', 'security', 'incident'].includes(input.action)
        )
          throw fail('Select a valid review action.');
        payload = {
          action: input.action,
          userId:
            typeof input.userId === 'string' ? input.userId.slice(0, 150) : '',
          note: text(input.note, 2000, 'review note'),
        };
        if (['quota', 'restore'].includes(input.action) && !payload.userId)
          throw fail('Select a customer account.');
        if (input.action === 'quota') {
          if (
            typeof input.quotaGb !== 'number' ||
            !Number.isFinite(input.quotaGb) ||
            input.quotaGb < 0.1 ||
            input.quotaGb > 100000
          )
            throw fail('Enter a valid quota.');
          payload.quotaGb = input.quotaGb;
        }
        if (input.action === 'restore') {
          if (input.identityVerified !== true)
            throw fail(
              'Complete identity verification before requesting restored access.',
            );
          const grant = await database.query(
            `SELECT 1 FROM operations_lookup_grants WHERE staff_id=$1 AND user_id=$2 AND expires_at>NOW() LIMIT 1`,
            [actor(req), payload.userId],
          );
          if (!grant.rowCount) throw fail('Verify the customer identity first, then request restored access.', 403);
          payload.identityVerified = true;
        }
      } else if (kind === 'policy_change') {
        if (!isAdmin(req)) throw fail('Administrator access is required.', 403);
        const scope = input.scope || 'files';
        if (!['files', 'storage', 'plan', 'session'].includes(scope))
          throw fail('Choose a policy area.');
        payload =
          scope === 'plan'
            ? {scope, ...validatePlanChange(input)}
            : {
                scope,
                changes: (scope === 'storage'
                  ? validateStoragePolicy
                  : scope === 'session'
                  ? validateSessionPolicy
                  : validateFilesPolicy)(input.changes),
              };
        payload.note = text(input.note, 2000, 'reason for the change');
      } else if (kind === 'incident') {
        if (!isAdmin(req)) throw fail('Administrator access is required.', 403);
        payload = {
          title: text(input.title, 120, 'incident title'),
          note: text(input.note, 2000, 'incident details'),
        };
      } else if (kind === 'webhook') {
        if (!isAdmin(req)) throw fail('Administrator access is required.', 403);
        let url;
        try {
          url = new URL(input.url);
        } catch {
          throw fail('Enter a valid HTTPS endpoint.');
        }
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.search ||
          url.hash
        )
          throw fail(
            'Use an HTTPS endpoint without credentials, query parameters, or fragments.',
          );
        payload = {
          name: text(input.name, 120, 'integration name'),
          url: url.href,
        };
      } else throw fail('Select a supported record type.');
      const id = kind === 'draft' ? `draft:${actor(req)}` : crypto.randomUUID();
      await transaction(async db => {
        await db.query(
          `INSERT INTO operations_records(id,kind,owner_id,owner_name,payload,status) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW() WHERE operations_records.owner_id=EXCLUDED.owner_id AND operations_records.kind='draft'`,
          [
            id,
            kind,
            actor(req),
            req.user.full_name || req.user.name || 'Operator',
            JSON.stringify(payload),
            ['draft', 'handoff', 'webhook', 'incident'].includes(kind)
              ? 'ACTIVE'
              : 'PENDING',
          ],
        );
        await audit(
          db,
          req,
          kind === 'draft' ? 'Message draft saved' : `${kind} created`,
          id,
        );
      });
      res.status(201).json({
        id,
        status: ['review', 'message_review', 'policy_change'].includes(kind)
          ? 'PENDING'
          : 'ACTIVE',
      });
    }),
  );
  router.post(
    '/operations/records/:id/decision',
    ...route(async (req, res) => {
      const decision = req.body?.decision;
      if (!['APPROVED', 'REJECTED', 'RESOLVED'].includes(decision))
        throw fail('Select a valid decision.');
      await transaction(async db => {
        const record = (
          await db.query(
            'SELECT * FROM operations_records WHERE id=$1 FOR UPDATE',
            [req.params.id],
          )
        ).rows[0];
        if (!record) throw fail('Review item not found.', 404);
        if (record.kind === 'incident' && decision === 'RESOLVED') {
          if (record.status !== 'ACTIVE')
            throw fail('This incident is already resolved.', 409);
        } else {
          if (
            !['review', 'message_review', 'policy_change', 'sharing_action'].includes(
              record.kind,
            ) ||
            record.status !== 'PENDING'
          )
            throw fail('This request has already been reviewed.', 409);
          if (record.owner_id === actor(req))
            throw fail('Another administrator must review your request.', 403);
          if (decision === 'RESOLVED') throw fail('Choose Approve or Reject.');
          if (decision === 'APPROVED' && record.kind === 'policy_change') {
            const scope = record.payload.scope || 'files';
            if (scope === 'plan') {
              const {planId, changes} = validatePlanChange(record.payload);
              const columns = {
                storageGb: 'storage_gb',
                deviceLimit: 'device_limit',
                recoveryCaseLimit: 'recovery_case_limit',
                priceCents: 'price_cents',
              };
              const keys = Object.keys(changes);
              const result = await db.query(
                `UPDATE plans SET ${keys
                  .map((key, index) => `${columns[key]}=$${index + 2}`)
                  .join(',')} WHERE id=$1 RETURNING id`,
                [planId, ...keys.map(key => changes[key])],
              );
              if (!result.rows.length) throw fail('Plan not found.', 404);
            } else {
              const settingKey = {storage: 'storage_policy', session: 'session_policy'}[scope] || 'files_policy';
              const defaultsFor =
                {storage: STORAGE_POLICY_DEFAULTS, session: SESSION_POLICY_DEFAULTS}[scope] || FILES_POLICY_DEFAULTS;
              const validate =
                {storage: validateStoragePolicy, session: validateSessionPolicy}[scope] || validateFilesPolicy;
              const validated = validate(record.payload.changes);
              if (scope === 'storage' && validated.defaultPlan) {
                const plan = await db.query('SELECT id FROM plans WHERE id=$1', [
                  validated.defaultPlan,
                ]);
                if (!plan.rows.length) throw fail('The default plan no longer exists.');
              }
              const current = (
                await db.query(
                  `SELECT value FROM operations_settings WHERE key=$1 FOR UPDATE`,
                  [settingKey],
                )
              ).rows[0]?.value;
              await db.query(
                `INSERT INTO operations_settings(key,value,updated_by) VALUES($1,$2,$3) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
                [
                  settingKey,
                  JSON.stringify({...defaultsFor, ...current, ...validated}),
                  actor(req),
                ],
              );
            }
          }
          if (decision === 'APPROVED' && record.kind === 'sharing_action') {
            const {action, targetId, options = {}} = record.payload;
            if (action === 'revoke_link') {
              const done = await db.query(`UPDATE "SecureShare" SET status='REVOKED',"updatedAt"=NOW() WHERE id=$1 AND status='ACTIVE' RETURNING id`, [targetId]);
              if (!done.rows.length) throw fail('This link is no longer active.', 409);
            } else if (action === 'restore_file') {
              const done = await db.query(`UPDATE "SecureFile" SET status='ACTIVE',"updatedAt"=NOW() WHERE id=$1 AND status='DELETED' RETURNING id`, [targetId]);
              if (!done.rows.length) throw fail('This file is no longer deleted.', 409);
            } else if (action === 'change_permissions') {
              const days = [7, 14, 30].includes(options.expiresInDays) ? options.expiresInDays : 7;
              const done = await db.query(
                `UPDATE "SecureShare" SET "expiresAt"=NOW()+make_interval(days => $2::int),"downloadAllowed"=CASE WHEN $3 THEN false ELSE "downloadAllowed" END,"updatedAt"=NOW() WHERE id=$1 AND status='ACTIVE' RETURNING id`,
                [targetId, days, options.disableDownload === true],
              );
              if (!done.rows.length) throw fail('This link is no longer active.', 409);
            }
          }
          if (
            decision === 'APPROVED' &&
            record.kind === 'review' &&
            ['quota', 'restore'].includes(record.payload.action)
          ) {
            const user = await account(db, record.payload.userId, req);
            if (String(user.role).toUpperCase() !== 'USER')
              throw fail(
                'Customer assistance cannot change privileged accounts.',
                403,
              );
            if (record.payload.action === 'quota')
              await db.query(
                'UPDATE users SET storage_limit_gb=$1 WHERE id::text=$2',
                [record.payload.quotaGb, user.id],
              );
            else
              await db.query(
                'UPDATE users SET operations_suspended=false WHERE id::text=$1',
                [user.id],
              );
          }
        }
        await db.query(
          'UPDATE operations_records SET status=$1,reviewed_by=$2,reviewed_at=NOW(),updated_at=NOW() WHERE id=$3',
          [decision, actor(req), record.id],
        );
        await audit(db, req, `Request ${decision.toLowerCase()}`, record.id);
      });
      res.json({ok: true});
    }, true),
  );
  router.delete(
    '/operations/webhooks/:id',
    ...route(async (req, res) => {
      await transaction(async db => {
        const result = await db.query(
          `DELETE FROM operations_records WHERE id=$1 AND kind='webhook' RETURNING id`,
          [req.params.id],
        );
        if (!result.rows.length) throw fail('Integration not found.', 404);
        await audit(db, req, 'Webhook removed', req.params.id);
      });
      res.json({ok: true});
    }, true),
  );
  router.get(
    '/operations/invitations',
    ...route(async (_req, res) => {
      res.json({
        invitations: (
          await database.query(
            'SELECT id,email,role,expires_at,accepted_at FROM operations_invitations ORDER BY expires_at DESC LIMIT 100',
          )
        ).rows,
      });
    }, true),
  );
  router.post(
    '/operations/invitations',
    ...route(async (req, res) => {
      const email = text(req.body?.email, 254, 'email').toLowerCase();
      const role = req.body?.role;
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !['ADMIN', 'STAFF'].includes(role)
      )
        throw fail('Enter an email and choose Admin or Staff.');
      if (role === 'ADMIN' && adminChangesNeedSuperAdmin() && !isSuperAdmin(req)) {
        await audit(database, req, 'Administrator invitation denied', email.slice(0, 120), {role}).catch(() => {});
        throw fail('Only a Super Admin can invite an Administrator.', 403);
      }
      const token = crypto.randomBytes(32).toString('hex');
      const id = crypto.randomUUID();
      const {inviteExpiryHours} = await staffSettings.load();
      await transaction(async db => {
        await db.query(
          `INSERT INTO operations_invitations(id,email,role,token_hash,invited_by,expires_at) VALUES($1,$2,$3,$4,$5,NOW()+make_interval(hours => $6::int))`,
          [id, email, role, hash(token), actor(req), inviteExpiryHours],
        );
        await audit(db, req, 'Invitation created', id, {role});
        await recordWorkspaceEvent(db, {
          eventType: 'USER_INVITED',
          sourceModule: 'USER_MANAGEMENT',
          actorId: actor(req),
          targetId: id,
          payload: {role},
        });
      });
      res.status(201).json({id, token, expiresInHours: inviteExpiryHours});
    }, true),
  );
  registerStaffCenter(router, {database, route, transaction, audit, fail, actor, isSuperAdmin, adminChangesNeedSuperAdmin, staffSettings});
  registerStaffExtras(router, {database, route, transaction, audit, fail, actor, isSuperAdmin, staffSettings, authenticate, ensure, text});
  router.patch('/operations/permissions/:userId', ...route(async (req, res) => {
    if (!isSuperAdmin(req)) throw fail('Only a Super Admin can change department access.', 403);
    const grants = req.body?.permissions;
    const {PERMISSIONS} = require('../security/operations-permissions');
    if (!Array.isArray(grants) || grants.length > PERMISSIONS.length || grants.some(value => !PERMISSIONS.includes(value)) || new Set(grants).size !== grants.length) throw fail('Choose valid department permissions.');
    const session = (await database.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL AND expires_at>NOW()`, [req.auth.sessionId, actor(req)])).rows[0];
    const verifiedAt = new Date(session?.mfa_verified_at || 0).getTime();
    if (!Number.isFinite(verifiedAt) || Date.now()-verifiedAt > 300000 || verifiedAt > Date.now()) throw Object.assign(fail('Verify MFA before changing department permissions.', 403), {responseCode: 'MFA_STEP_UP_REQUIRED'});
    await transaction(async db => {
      const target = (await db.query(`UPDATE users SET operations_permissions=$1::jsonb WHERE id::text=$2 AND UPPER(role)='STAFF' AND account_deleted_at IS NULL RETURNING id`, [JSON.stringify(grants), req.params.userId])).rows[0];
      if (!target) throw fail('Staff account not found.', 404);
      await audit(db, req, 'Department permissions changed', req.params.userId, {permissions: grants});
    });
    res.json({permissions: grants});
  }, true));

  // R8.3: legal hold on a device's registration location. While held it cannot be deleted by the owner, by removing the device, or by an erase request.
  // Only a Super Admin can place or release a hold, with MFA verified in the last five minutes, a written reason, and an audit entry.
  router.put('/operations/devices/:deviceId/registration-location/hold', ...route(async (req, res) => {
    if (!isSuperAdmin(req)) throw fail('Only a Super Admin can place or release a legal hold.', 403);
    if (typeof req.body?.hold !== 'boolean') throw fail('Say whether to place or release the hold.');
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (req.body.hold && reason.length < 5) throw fail('A written reason is required to place a legal hold.');
    const session = (await database.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL AND expires_at>NOW()`, [req.auth.sessionId, actor(req)])).rows[0];
    const verifiedAt = new Date(session?.mfa_verified_at || 0).getTime();
    if (!Number.isFinite(verifiedAt) || Date.now() - verifiedAt > 300000 || verifiedAt > Date.now()) throw Object.assign(fail('Verify MFA before changing a legal hold.', 403), {responseCode: 'MFA_STEP_UP_REQUIRED'});
    const holds = require('../services/registration-location');
    const changed = await transaction(async db => {
      const found = await holds.setLegalHold(db, {deviceId: req.params.deviceId, hold: req.body.hold, reason});
      if (found) await audit(db, req, req.body.hold ? 'Registration location legal hold placed' : 'Registration location legal hold released', req.params.deviceId, {reason: req.body.hold ? reason : undefined});
      return found;
    });
    if (!changed) throw fail('That device has no registration location.', 404);
    res.json({deviceId: req.params.deviceId, legalHold: req.body.hold});
  }, true));

  // Legal-hold administration (read side). Super Admin only; lists the holds currently in force, or looks one device up by id so a hold can be placed.
  // Coordinates are never returned: staff manage the hold, they do not read the location here.
  router.get('/operations/registration-location-holds', ...route(async (req, res) => {
    if (!isSuperAdmin(req)) throw fail('Only a Super Admin can manage legal holds.', 403);
    const rows = (await database.query(`SELECT l."deviceId" AS device_id, d.name AS device_name, u.email AS owner_email, l.legal_hold_reason AS reason, l.legal_hold_at AS since
        FROM device_registration_locations l LEFT JOIN devices d ON d.id::text = l."deviceId"::text LEFT JOIN users u ON u.id::text = l."userId"::text
        WHERE l.legal_hold = TRUE ORDER BY l.legal_hold_at DESC NULLS LAST LIMIT 200`)).rows;
    res.json({holds: rows.map(row => ({deviceId: row.device_id, deviceName: row.device_name || null, ownerEmail: row.owner_email || null, reason: row.reason || '', since: row.since}))});
  }, true));

  router.get('/operations/devices/:deviceId/registration-location/hold', ...route(async (req, res) => {
    if (!isSuperAdmin(req)) throw fail('Only a Super Admin can manage legal holds.', 403);
    const row = (await database.query(`SELECT l.legal_hold, l.legal_hold_reason, l.legal_hold_at, d.name AS device_name, u.email AS owner_email
        FROM device_registration_locations l LEFT JOIN devices d ON d.id::text = l."deviceId"::text LEFT JOIN users u ON u.id::text = l."userId"::text
        WHERE l."deviceId"::text = $1 LIMIT 1`, [String(req.params.deviceId).slice(0, 64)])).rows[0];
    if (!row) throw fail('That device has no registration location.', 404);
    res.json({deviceId: req.params.deviceId, deviceName: row.device_name || null, ownerEmail: row.owner_email || null, legalHold: row.legal_hold === true, reason: row.legal_hold ? row.legal_hold_reason || '' : '', since: row.legal_hold ? row.legal_hold_at : null});
  }, true));

  // Invitation acceptance intentionally permits an ordinary authenticated account.
  router.post(
    '/operations/invitations/accept',
    authenticate,
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      try {
        if (!/^[a-f0-9]{64}$/.test(req.body?.token || ''))
          throw fail('Invalid invitation.');
        await ensure();
        const role = await transaction(async db => {
          const invite = (
            await db.query(
              `SELECT * FROM operations_invitations WHERE token_hash=$1 AND accepted_at IS NULL AND expires_at>NOW() FOR UPDATE`,
              [hash(req.body.token)],
            )
          ).rows[0];
          if (
            !invite ||
            invite.email.toLowerCase() !== String(req.user.email).toLowerCase()
          )
            throw fail(
              'This invitation is invalid, expired, or belongs to a different account.',
              403,
            );
          const user = (
            await db.query(
              `SELECT role,COALESCE((to_jsonb(users)->>'email_verified')::boolean,false) AS verified FROM users WHERE id::text=$1 FOR UPDATE`,
              [actor(req)],
            )
          ).rows[0];
          if (!user?.verified)
            throw fail(
              'Verify your account email before accepting this invitation.',
              403,
            );
          if (!['USER', 'STAFF'].includes(String(user.role).toUpperCase()))
            throw fail(
              'Existing administrator roles cannot be changed by invitation.',
              409,
            );
          if (
            String(user.role).toUpperCase() === 'STAFF' &&
            invite.role === 'STAFF'
          )
            throw fail('This account already has staff access.', 409);
          await db.query('UPDATE users SET role=$1 WHERE id::text=$2', [
            invite.role,
            actor(req),
          ]);
          await db.query(
            'UPDATE operations_invitations SET accepted_at=NOW() WHERE id=$1',
            [invite.id],
          );
          await audit(db, req, 'Invitation accepted', invite.id, {
            role: invite.role,
          });
          await recordWorkspaceEvent(db, {
            eventType: 'USER_ROLE_CHANGED',
            sourceModule: 'INVITATIONS',
            actorId: actor(req),
            targetId: actor(req),
            payload: {role: invite.role},
          });
          return invite.role;
        });
        res.json({ok: true, role});
      } catch (error) {
        res.status(error.status || 503).json({
          error: error.status
            ? error.message
            : 'Unable to accept invitation. Please retry.',
        });
      }
    },
  );
  return router;
}

function operationalPolicy(database = pool) {
  return async (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    try {
      const result = await database.query(
        `SELECT value FROM operations_settings WHERE key='policies'`,
      );
      const value = {...defaults, ...result.rows[0]?.value};
      if (value.maintenance)
        return res.status(503).json({
          error:
            'Customer changes are temporarily paused for maintenance. Please retry later.',
        });
      if (
        !value.uploadsEnabled &&
        req.method === 'POST' &&
        /^\/(secure-files\/upload|backups|registration-uploads|uploads|devices\/register-mobile)\/?$/.test(
          req.path,
        )
      )
        return res
          .status(503)
          .json({error: 'New uploads are temporarily paused.'});
      if (
        !value.sharingEnabled &&
        ((req.method === 'POST' &&
          /^\/(secure-sharing|sharing|shares)\/?$/.test(req.path)) ||
          (req.method === 'PATCH' &&
            /^\/secure-files\/[^/]+\/share\/?$/.test(req.path)))
      )
        return res
          .status(403)
          .json({error: 'New sharing is disabled by organization policy.'});
      next();
    } catch (error) {
      if (error.code === '42P01' && process.env.NODE_ENV !== 'production') return next();
      res.status(503).json({
        error: 'Organization policy validation is unavailable. Please retry.',
      });
    }
  };
}
module.exports = {createOperationsRouter, operationalPolicy};
