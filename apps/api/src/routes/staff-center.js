'use strict';
/**
 * Staff Management Center: the server side of the Roles & Permissions, Assignments, Performance, Access Control,
 * ID Cards and Settings tabs. Registered on the operations router so it shares its authentication, department
 * permissions, audit trail and error handling.
 *
 *   GET  /operations/staff-center/settings                     staff policy (staff with the directory permission may read)
 *   PUT  /operations/staff-center/settings                     change it (administrators)
 *   GET  /operations/staff-center/performance?days=7|30|90     per-person support performance from support_tickets + audit
 *   GET  /operations/staff-center/access                       per-person sessions and MFA (administrators)
 *   POST /operations/staff-center/access/:userId/sign-out      revoke every session of a staff account (administrators)
 *   POST /operations/staff-center/access/:userId/password-reset  email the person a reset link (administrators)
 *   GET  /operations/staff-center/id-cards                     issued cards
 *   POST /operations/staff-center/id-cards                     issue a card {userId} (administrators)
 *   POST /operations/staff-center/id-cards/:id/revoke          revoke a card (administrators)
 *   GET  /operations/staff-center/id-cards/verify?serial=|token=  check a card by its serial or the signed token in its QR code
 *   GET  /operations/staff-center/id-cards/:id/photo           the photo printed on a card
 *   PATCH/DELETE /operations/teams/:id                         rename / delete a team (administrators)
 *
 * Settings that are enforced, not just stored: invitation expiry (POST /operations/invitations), "require MFA for staff"
 * (the operations route guard), the performance targets (performance figures) and the ID-card validity (card issue).
 */
const crypto = require('crypto');

const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'DATABASE_ADMIN', 'STAFF'];
const DEFAULT_STAFF_SETTINGS = Object.freeze({
  inviteExpiryHours: 24,
  defaultInviteRole: 'STAFF',
  requireStaffMfa: false,
  firstResponseTargetHours: 4,
  resolutionTargetHours: 48,
  idCardValidityDays: 365,
  // Staff User Mgt extras (staff-extras.js)
  autoAssign: 'off', // off | round_robin | least_busy: new unassigned tickets go to available, signed-in staff
  accessReviewDays: 90, // a Super Admin re-confirms each staff member's permissions this often
  accessReviewAutoRemove: true, // department permissions nobody confirmed within 14 days of the due date are removed
  lookupAlertPerHour: 10, // customer identity verifications by one person in an hour that raise an alert
  workHoursStart: 7, // staff activity outside these hours (in workTimezone) raises an alert
  workHoursEnd: 20,
  workTimezone: 'UTC',
});
const AUTO_ASSIGN_MODES = ['off', 'round_robin', 'least_busy'];
const ACCESS_REVIEW_DAYS = [30, 60, 90, 180];
const INVITE_EXPIRY_HOURS = [24, 48, 72, 168];
const ID_CARD_VALIDITY_DAYS = [90, 180, 365, 730];
const CACHE_MS = 30_000;
const SERIAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so a serial read aloud or typed is unambiguous

/** Staff policy, read from operations_settings('staff_settings') and cached briefly (the route guard reads it on every request). */
function createStaffSettings(database) {
  let cached = null;
  const load = async (db = database) => {
    if (db === database && cached && cached.expires > Date.now()) return cached.value;
    const row = (await db.query(`SELECT value FROM operations_settings WHERE key='staff_settings'`).catch(() => ({rows: []}))).rows[0];
    const value = {...DEFAULT_STAFF_SETTINGS, ...(row?.value && typeof row.value === 'object' ? row.value : {})};
    if (db === database) cached = {value, expires: Date.now() + CACHE_MS};
    return value;
  };
  return {load, invalidate: () => { cached = null; }};
}

/**
 * The QR code on a card carries a signed token, not just the serial: `<card id>.<HMAC-SHA256(card id + serial)>`. A forged or
 * altered code fails the signature before any lookup. The token only identifies a card for verification; it is never a
 * credential: verifying needs a signed-in staff session, and the answer is always the card's and the person's live status.
 * Key: STAFF_CARD_SECRET, or a key derived from JWT_SECRET for a domain of its own.
 */
function cardKey() {
  const base = process.env.STAFF_CARD_SECRET || process.env.JWT_SECRET;
  if (!base) return null;
  return process.env.STAFF_CARD_SECRET ? Buffer.from(base) : crypto.createHmac('sha256', base).update('isavecloud/staff-id-card/v1').digest();
}
const b64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function signCard(id, serialValue) {
  const key = cardKey();
  if (!key) return null;
  return `${id}.${b64url(crypto.createHmac('sha256', key).update(`${id}|${serialValue}`).digest())}`;
}
/** The card id from a token whose signature checks out for the stored serial (checked again after the lookup). */
function tokenCardId(token) {
  const match = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  return match ? match[1] : null;
}
function tokenMatches(token, id, serialValue) {
  const expected = signCard(id, serialValue);
  if (!expected || expected.length !== String(token).length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(token)));
}

function serial() {
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (const byte of bytes) out += SERIAL_ALPHABET[byte % SERIAL_ALPHABET.length];
  return `ISC-${out.slice(0, 5)}-${out.slice(5, 10)}`;
}

const hours = (from, to) => (new Date(to).getTime() - new Date(from).getTime()) / 3_600_000;
const average = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const round1 = value => (value === null ? null : Math.round(value * 10) / 10);
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const CLOSED = new Set(['resolved', 'closed', 'done', 'cancelled']);

function registerStaffCenter(router, ctx) {
  const {database, route, transaction, audit, fail, actor, isSuperAdmin, adminChangesNeedSuperAdmin, staffSettings} = ctx;

  /** A staff-role account (not deleted), locked for the change. Non-super-admins cannot act on administrators when that policy is on. */
  const staffTarget = async (db, req, id) => {
    const row = (await db.query(
      `SELECT id::text AS id,email,COALESCE(full_name,name,'Staff') AS name,UPPER(COALESCE(role,'USER')) AS role,COALESCE(operations_suspended,false) AS suspended
       FROM users WHERE id::text=$1 AND account_deleted_at IS NULL FOR UPDATE`, [String(id).slice(0, 64)])).rows[0];
    if (!row || !STAFF_ROLES.includes(row.role)) throw fail('Staff account not found.', 404);
    if (['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(row.role) && adminChangesNeedSuperAdmin() && !isSuperAdmin(req)) {
      throw fail('Only a Super Admin can do this to an administrator account.', 403);
    }
    return row;
  };

  // ---------------------------------------------------------------- settings
  router.get('/operations/staff-center/settings', ...route(async (_req, res) => {
    const settings = await staffSettings.load();
    res.json({
      settings,
      options: {inviteExpiryHours: INVITE_EXPIRY_HOURS, idCardValidityDays: ID_CARD_VALIDITY_DAYS, defaultInviteRole: ['STAFF', 'ADMIN']},
      // Read-only facts the page shows next to the editable policy.
      policy: {adminChangesNeedSuperAdmin: adminChangesNeedSuperAdmin(), departmentChangesNeedSuperAdminAndMfa: true},
    });
  }));

  router.put('/operations/staff-center/settings', ...route(async (req, res) => {
    const input = req.body?.changes;
    if (!input || typeof input !== 'object') throw fail('Choose at least one setting to change.');
    const next = {};
    const has = key => Object.prototype.hasOwnProperty.call(input, key);
    if (has('inviteExpiryHours')) {
      if (!INVITE_EXPIRY_HOURS.includes(input.inviteExpiryHours)) throw fail('Choose an invitation expiry from the list.');
      next.inviteExpiryHours = input.inviteExpiryHours;
    }
    if (has('defaultInviteRole')) {
      if (!['STAFF', 'ADMIN'].includes(input.defaultInviteRole)) throw fail('Choose Staff or Admin as the default invitation role.');
      next.defaultInviteRole = input.defaultInviteRole;
    }
    if (has('requireStaffMfa')) {
      if (typeof input.requireStaffMfa !== 'boolean') throw fail('Set "require MFA for staff" to on or off.');
      next.requireStaffMfa = input.requireStaffMfa;
    }
    for (const [key, min, max, label] of [['firstResponseTargetHours', 1, 72, 'first-response target'], ['resolutionTargetHours', 1, 720, 'resolution target']]) {
      if (has(key)) {
        if (!Number.isInteger(input[key]) || input[key] < min || input[key] > max) throw fail(`Enter a ${label} between ${min} and ${max} hours.`);
        next[key] = input[key];
      }
    }
    if (has('idCardValidityDays')) {
      if (!ID_CARD_VALIDITY_DAYS.includes(input.idCardValidityDays)) throw fail('Choose an ID-card validity from the list.');
      next.idCardValidityDays = input.idCardValidityDays;
    }
    if (has('autoAssign')) {
      if (!AUTO_ASSIGN_MODES.includes(input.autoAssign)) throw fail('Choose Off, Round robin or Least busy for automatic assignment.');
      next.autoAssign = input.autoAssign;
    }
    if (has('accessReviewDays')) {
      if (!ACCESS_REVIEW_DAYS.includes(input.accessReviewDays)) throw fail('Choose an access-review period from the list.');
      next.accessReviewDays = input.accessReviewDays;
    }
    if (has('accessReviewAutoRemove')) {
      if (typeof input.accessReviewAutoRemove !== 'boolean') throw fail('Set automatic removal to on or off.');
      next.accessReviewAutoRemove = input.accessReviewAutoRemove;
    }
    if (has('lookupAlertPerHour')) {
      if (!Number.isInteger(input.lookupAlertPerHour) || input.lookupAlertPerHour < 2 || input.lookupAlertPerHour > 200) throw fail('Enter a lookup alert threshold between 2 and 200 an hour.');
      next.lookupAlertPerHour = input.lookupAlertPerHour;
    }
    for (const key of ['workHoursStart', 'workHoursEnd']) {
      if (has(key)) {
        if (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > 24) throw fail('Enter working hours between 0 and 24.');
        next[key] = input[key];
      }
    }
    if (has('workTimezone')) {
      try { new Intl.DateTimeFormat('en-US', {timeZone: String(input.workTimezone)}); } catch { throw fail('Choose a valid time zone.'); }
      next.workTimezone = String(input.workTimezone).slice(0, 64);
    }
    if (!Object.keys(next).length) throw fail('Choose at least one setting to change.');
    const saved = await transaction(async db => {
      const before = await staffSettings.load(db);
      const merged = {...before, ...next};
      if (merged.workHoursStart >= merged.workHoursEnd) throw fail('Working hours must start before they end.');
      await db.query(
        `INSERT INTO operations_settings(key,value,updated_by) VALUES('staff_settings',$1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
        [JSON.stringify(merged), actor(req)],
      );
      const changes = Object.entries(next).filter(([key, value]) => before[key] !== value).map(([key, value]) => ({setting: key, from: before[key], to: value}));
      await audit(db, req, 'Staff settings changed', 'staff_settings', {changes});
      return merged;
    });
    staffSettings.invalidate();
    res.json({settings: saved});
  }, true));

  // ---------------------------------------------------------------- performance
  router.get('/operations/staff-center/performance', ...route(async (req, res) => {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const settings = await staffSettings.load();
    const since = Date.now() - days * 86_400_000;
    const staff = (await database.query(
      `SELECT id::text AS id,COALESCE(full_name,name,email) AS name,email,UPPER(COALESCE(role,'USER')) AS role,COALESCE(operations_suspended,false) AS suspended
       FROM users WHERE account_deleted_at IS NULL AND UPPER(COALESCE(role,'')) = ANY($1) ORDER BY COALESCE(full_name,name,email)`, [STAFF_ROLES])).rows;
    const tickets = (await database.query(
      `SELECT assignee_id AS "assigneeId",created_at AS "createdAt",first_response_at AS "firstResponseAt",resolved_at AS "resolvedAt",LOWER(COALESCE(status,'open')) AS status
       FROM support_tickets WHERE assignee_id IS NOT NULL AND (created_at >= NOW()-make_interval(days => $1::int) OR resolved_at >= NOW()-make_interval(days => $1::int) OR (resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($2)))`,
      [days, [...CLOSED]])).rows;
    const actions = new Map((await database.query(
      `SELECT actor_id AS id,count(*)::int AS count FROM operations_audit WHERE created_at >= NOW()-make_interval(days => $1::int) GROUP BY actor_id`, [days])).rows.map(row => [row.id, row.count]));
    const lastActive = new Map((await database.query(
      `SELECT "userId"::text AS id,max(last_used_at) AS at FROM auth_sessions GROUP BY "userId"`).catch(() => ({rows: []}))).rows.map(row => [row.id, row.at]));

    const inWindow = value => value && new Date(value).getTime() >= since;
    const people = staff.map(person => {
      const mine = tickets.filter(ticket => ticket.assigneeId === person.id);
      const assigned = mine.filter(ticket => inWindow(ticket.createdAt));
      const resolved = mine.filter(ticket => inWindow(ticket.resolvedAt));
      const open = mine.filter(ticket => !ticket.resolvedAt && !CLOSED.has(ticket.status));
      const responded = assigned.filter(ticket => ticket.firstResponseAt);
      const firstResponse = responded.map(ticket => hours(ticket.createdAt, ticket.firstResponseAt)).filter(value => value >= 0);
      const resolution = resolved.map(ticket => hours(ticket.createdAt, ticket.resolvedAt)).filter(value => value >= 0);
      return {
        id: person.id, name: person.name, email: person.email, role: person.role, suspended: person.suspended,
        assigned: assigned.length,
        resolved: resolved.length,
        open: open.length,
        avgFirstResponseHours: round1(average(firstResponse)),
        avgResolutionHours: round1(average(resolution)),
        firstResponseOnTarget: percent(firstResponse.filter(value => value <= settings.firstResponseTargetHours).length, firstResponse.length),
        resolutionOnTarget: percent(resolution.filter(value => value <= settings.resolutionTargetHours).length, resolution.length),
        actions: actions.get(person.id) || 0,
        lastActive: lastActive.get(person.id) || null,
      };
    });

    // Tickets resolved and assigned per UTC day across the team, for the trend.
    const series = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      series.push({day, resolved: 0, assigned: 0});
    }
    const byDay = new Map(series.map(point => [point.day, point]));
    for (const ticket of tickets) {
      if (inWindow(ticket.resolvedAt)) { const point = byDay.get(new Date(ticket.resolvedAt).toISOString().slice(0, 10)); if (point) point.resolved += 1; }
      if (inWindow(ticket.createdAt)) { const point = byDay.get(new Date(ticket.createdAt).toISOString().slice(0, 10)); if (point) point.assigned += 1; }
    }
    const all = people.reduce((sum, person) => ({assigned: sum.assigned + person.assigned, resolved: sum.resolved + person.resolved, open: sum.open + person.open}), {assigned: 0, resolved: 0, open: 0});
    const unassignedOpen = Number((await database.query(
      `SELECT count(*)::int AS count FROM support_tickets WHERE assignee_id IS NULL AND resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($1)`, [[...CLOSED]])).rows[0]?.count || 0);
    res.json({
      days,
      targets: {firstResponseHours: settings.firstResponseTargetHours, resolutionHours: settings.resolutionTargetHours},
      totals: {...all, unassignedOpen},
      staff: people,
      series,
    });
  }));

  // ---------------------------------------------------------------- my staff ID card (staff workspace)
  // The signed-in person's own card only (newest first: the active one if there is one), with its photo, for viewing and
  // printing. Every staff account may read it (the path maps to "support"); nothing here reaches anyone else's card.
  router.get('/operations/my-staff-card', ...route(async (req, res) => {
    const row = (await database.query(
      `SELECT id,owner_name,payload,status,created_at FROM operations_records WHERE kind='staff_id_card' AND payload->>'userId'=$1
       ORDER BY (status='ACTIVE') DESC, created_at DESC LIMIT 1`, [actor(req)])).rows[0];
    if (!row) return res.json({card: null, photo: null});
    res.json({card: cardOut(row), photo: row.payload?.photo || null});
  }));

  // ---------------------------------------------------------------- my assignments (staff workspace)
  // The signed-in person's own support work: tickets assigned to them, what they received and solved in the period, their
  // response and resolution times against the configured targets, and their open work with what is overdue. Every staff
  // account may read it (the path maps to "support"); the team-wide report stays at /operations/staff-center/performance.
  router.get('/operations/my-assignments', ...route(async (req, res) => {
    const me = actor(req);
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const settings = await staffSettings.load();
    const since = Date.now() - days * 86_400_000;
    const now = Date.now();
    const tickets = (await database.query(
      `SELECT id,ticket_no AS "no",subject,COALESCE(category,'general') AS category,UPPER(COALESCE(priority,'standard')) AS priority,
         LOWER(COALESCE(status,'open')) AS status,created_at AS "createdAt",updated_at AS "updatedAt",first_response_at AS "firstResponseAt",
         resolved_at AS "resolvedAt",escalated_at AS "escalatedAt"
       FROM support_tickets WHERE assignee_id=$1 AND (created_at >= NOW()-make_interval(days => $2::int) OR resolved_at >= NOW()-make_interval(days => $2::int)
         OR (resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($3)))
       ORDER BY created_at DESC LIMIT 1000`, [me, days, [...CLOSED]])).rows;
    const inWindow = value => value && new Date(value).getTime() >= since;
    const isOpen = ticket => !ticket.resolvedAt && !CLOSED.has(ticket.status);
    const received = tickets.filter(ticket => inWindow(ticket.createdAt));
    const resolved = tickets.filter(ticket => inWindow(ticket.resolvedAt));
    const open = tickets.filter(isOpen);
    const firstResponse = received.filter(ticket => ticket.firstResponseAt).map(ticket => hours(ticket.createdAt, ticket.firstResponseAt)).filter(value => value >= 0);
    const resolution = resolved.map(ticket => hours(ticket.createdAt, ticket.resolvedAt)).filter(value => value >= 0);
    const ageHours = ticket => (now - new Date(ticket.createdAt).getTime()) / 3_600_000;
    const openOut = open.map(ticket => {
      const age = ageHours(ticket);
      const awaitingReply = !ticket.firstResponseAt;
      return {
        id: ticket.id, no: ticket.no, subject: ticket.subject, category: ticket.category, priority: ticket.priority, status: ticket.status,
        createdAt: ticket.createdAt, updatedAt: ticket.updatedAt, escalated: Boolean(ticket.escalatedAt), awaitingReply,
        ageHours: round1(age),
        // Overdue against the targets: no first reply within the first-response target, or still open past the resolution target.
        overdue: (awaitingReply && age > settings.firstResponseTargetHours) || age > settings.resolutionTargetHours,
        dueInHours: round1((awaitingReply ? settings.firstResponseTargetHours : settings.resolutionTargetHours) - age),
      };
    }).sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueInHours ?? 0) - (b.dueInHours ?? 0));
    const count = (list, key) => Object.entries(list.reduce((map, ticket) => ({...map, [ticket[key]]: (map[ticket[key]] || 0) + 1}), {}))
      .map(([name, value]) => ({name, value})).sort((a, b) => b.value - a.value);
    const series = [];
    for (let i = days - 1; i >= 0; i -= 1) series.push({day: new Date(now - i * 86_400_000).toISOString().slice(0, 10), received: 0, resolved: 0});
    const byDay = new Map(series.map(point => [point.day, point]));
    for (const ticket of received) { const point = byDay.get(new Date(ticket.createdAt).toISOString().slice(0, 10)); if (point) point.received += 1; }
    for (const ticket of resolved) { const point = byDay.get(new Date(ticket.resolvedAt).toISOString().slice(0, 10)); if (point) point.resolved += 1; }
    const actions = Number((await database.query(
      `SELECT count(*)::int AS count FROM operations_audit WHERE actor_id=$1 AND created_at >= NOW()-make_interval(days => $2::int)`, [me, days])).rows[0]?.count || 0);
    const unassignedOpen = Number((await database.query(
      `SELECT count(*)::int AS count FROM support_tickets WHERE assignee_id IS NULL AND resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($1)`, [[...CLOSED]])).rows[0]?.count || 0);
    res.json({
      days,
      targets: {firstResponseHours: settings.firstResponseTargetHours, resolutionHours: settings.resolutionTargetHours},
      totals: {
        received: received.length, resolved: resolved.length, open: open.length,
        overdue: openOut.filter(ticket => ticket.overdue).length, awaitingReply: openOut.filter(ticket => ticket.awaitingReply).length,
        escalated: openOut.filter(ticket => ticket.escalated).length, actions, unassignedOpen,
      },
      rates: {
        avgFirstResponseHours: round1(average(firstResponse)), avgResolutionHours: round1(average(resolution)),
        firstResponseOnTarget: percent(firstResponse.filter(value => value <= settings.firstResponseTargetHours).length, firstResponse.length),
        resolutionOnTarget: percent(resolution.filter(value => value <= settings.resolutionTargetHours).length, resolution.length),
        resolutionRate: percent(received.filter(ticket => ticket.resolvedAt).length, received.length),
      },
      open: openOut.slice(0, 100),
      recentlyResolved: resolved.sort((a, b) => new Date(b.resolvedAt) - new Date(a.resolvedAt)).slice(0, 10)
        .map(ticket => ({id: ticket.id, no: ticket.no, subject: ticket.subject, category: ticket.category, priority: ticket.priority, resolvedAt: ticket.resolvedAt, resolutionHours: round1(hours(ticket.createdAt, ticket.resolvedAt))})),
      byCategory: count(received, 'category'),
      byPriority: count(open, 'priority'),
      series,
    });
  }));

  // ---------------------------------------------------------------- my account access, role and permissions (staff workspace)
  // The signed-in person's own account only: role, department permissions, status, MFA and sessions. Every staff account may
  // read it (the path maps to "support"); nothing here reaches anyone else's account.
  router.get('/operations/my-staff-access', ...route(async (req, res) => {
    const me = actor(req);
    const user = (await database.query(
      `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,u.email) AS name,UPPER(COALESCE(u.role,'USER')) AS role,
         COALESCE(u.operations_suspended,false) AS suspended,COALESCE(to_jsonb(u)->'operations_permissions','[]'::jsonb) AS permissions,t.name AS team
       FROM users u LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text LEFT JOIN operations_teams t ON t.id=ut.team_id
       WHERE u.id::text=$1`, [me])).rows[0];
    if (!user) throw fail('Account not found.', 404);
    // One row per device (same browser and address): every sign-in opens a session, so a single browser can hold many.
    const sessions = (await database.query(
      `SELECT user_agent AS "userAgent",ip_address AS ip,count(*)::int AS sessions,min(created_at) AS "firstSignIn",
         max(COALESCE(last_used_at,created_at)) AS "lastUsedAt",bool_or(id=$2) AS current
       FROM auth_sessions WHERE "userId"::text=$1 AND revoked_at IS NULL AND expires_at>NOW()
       GROUP BY user_agent,ip_address ORDER BY bool_or(id=$2) DESC,max(COALESCE(last_used_at,created_at)) DESC LIMIT 50`,
      [me, String(req.auth?.sessionId || '')])).rows;
    const mfa = Boolean((await database.query('SELECT 1 FROM user_mfa_settings WHERE user_id::text=$1 AND enabled=true LIMIT 1', [me]).catch(() => ({rows: []}))).rows[0]);
    const settings = await staffSettings.load();
    res.json({
      account: {...user, permissions: user.role === 'STAFF' && Array.isArray(user.permissions) ? user.permissions : [], mfa},
      devices: sessions,
      activeSessions: sessions.reduce((sum, device) => sum + device.sessions, 0),
      policy: {requireStaffMfa: settings.requireStaffMfa, adminChangesNeedSuperAdmin: adminChangesNeedSuperAdmin()},
    });
  }));

  // Sign the person out of their own other devices; the session making the request stays signed in.
  router.post('/operations/my-staff-access/sign-out-others', ...route(async (req, res) => {
    const revoked = await transaction(async db => {
      const result = await db.query(
        `UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL AND id<>$2`, [actor(req), String(req.auth?.sessionId || '')]);
      await audit(db, req, 'Signed out of other sessions', actor(req), {revoked: result.rowCount});
      return result.rowCount;
    });
    res.json({revoked});
  }));

  // ---------------------------------------------------------------- staff roster
  // Read-only list of staff accounts and departments for the staff workspace's Staff User Mgt page. Every staff account may
  // read it (the path maps to the "support" department, which all staff have): it carries no customers, no invitations and
  // no department-permission lists, unlike GET /operations/directory, which needs the directory permission.
  router.get('/operations/staff-roster', ...route(async (_req, res) => {
    const users = (await database.query(
      `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,u.email) AS name,UPPER(COALESCE(u.role,'USER')) AS role,
         COALESCE(u.operations_suspended,false) AS suspended,true AS verified,ut.team_id AS "teamId",t.name AS team,
         (SELECT max(s.last_used_at) FROM auth_sessions s WHERE s."userId"::text=u.id::text) AS "lastActive"
       FROM users u LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text LEFT JOIN operations_teams t ON t.id=ut.team_id
       WHERE u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'')) = ANY($1) ORDER BY COALESCE(u.full_name,u.name,u.email)`, [STAFF_ROLES])).rows;
    const mfa = new Set((await database.query('SELECT user_id::text AS id FROM user_mfa_settings WHERE enabled=true').catch(() => ({rows: []}))).rows.map(row => row.id));
    const teams = (await database.query(
      `SELECT t.id,t.name,(SELECT count(*)::int FROM operations_user_teams ut WHERE ut.team_id=t.id) AS members FROM operations_teams t ORDER BY lower(t.name)`)).rows;
    res.json({users: users.map(user => ({...user, mfa: mfa.has(user.id)})), teams, invites: []});
  }));

  // ---------------------------------------------------------------- access control
  router.get('/operations/staff-center/access', ...route(async (_req, res) => {
    const rows = (await database.query(
      `SELECT u.id::text AS id,COALESCE(u.full_name,u.name,u.email) AS name,u.email,UPPER(COALESCE(u.role,'USER')) AS role,COALESCE(u.operations_suspended,false) AS suspended,
         (SELECT count(*)::int FROM auth_sessions s WHERE s."userId"::text=u.id::text AND s.revoked_at IS NULL AND s.expires_at>NOW()) AS "activeSessions",
         (SELECT max(s.last_used_at) FROM auth_sessions s WHERE s."userId"::text=u.id::text) AS "lastActive"
       FROM users u WHERE u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'')) = ANY($1) ORDER BY COALESCE(u.full_name,u.name,u.email)`, [STAFF_ROLES])).rows;
    const mfa = new Set((await database.query('SELECT user_id::text AS id FROM user_mfa_settings WHERE enabled=true').catch(() => ({rows: []}))).rows.map(row => row.id));
    let resetAvailable = true;
    try { require('../lib/password-recovery').deliveryConfig(); } catch { resetAvailable = false; }
    // Names of the settings still needed (never their values), so an administrator can see what setup remains.
    const missing = resetAvailable ? [] : [
      ['PUBLIC_WEB_URL', (() => { try { return Boolean(new URL(process.env.PUBLIC_WEB_URL)); } catch { return false; } })()],
      ['PASSWORD_RESET_OUTBOX_KEY', Buffer.from(process.env.PASSWORD_RESET_OUTBOX_KEY || '', 'base64').length === 32],
      ['RESEND_API_KEY', Boolean(process.env.RESEND_API_KEY)],
      ['PASSWORD_RESET_FROM', Boolean(process.env.PASSWORD_RESET_FROM)],
    ].filter(([, present]) => !present).map(([name]) => name);
    res.json({staff: rows.map(row => ({...row, mfa: mfa.has(row.id)})), passwordResetAvailable: resetAvailable, passwordResetMissing: missing});
  }, true));

  router.post('/operations/staff-center/access/:userId/sign-out', ...route(async (req, res) => {
    if (req.params.userId === actor(req)) throw fail('To end your own sessions, sign out from your profile menu.');
    const revoked = await transaction(async db => {
      const target = await staffTarget(db, req, req.params.userId);
      const result = await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL`, [target.id]);
      await audit(db, req, 'Staff sessions revoked', target.id, {sessions: result.rowCount});
      return result.rowCount;
    });
    res.json({revoked});
  }, true));

  router.post('/operations/staff-center/access/:userId/password-reset', ...route(async (req, res) => {
    const recovery = require('../lib/password-recovery');
    try { recovery.deliveryConfig(); } catch {
      throw Object.assign(fail('Password-reset email is not configured on this server, so no link can be sent. Configure PUBLIC_WEB_URL, RESEND_API_KEY, PASSWORD_RESET_FROM and PASSWORD_RESET_OUTBOX_KEY.', 503), {responseCode: 'PASSWORD_RESET_UNAVAILABLE'});
    }
    const target = await transaction(async db => {
      const row = await staffTarget(db, req, req.params.userId);
      await audit(db, req, 'Staff password reset sent', row.id, {});
      return row;
    });
    // The person receives the link at their own address; the administrator never sees the token.
    await require('./auth').passwordRecovery.request(String(target.email).toLowerCase());
    res.json({sent: true});
  }, true));

  // ---------------------------------------------------------------- ID cards
  const cardOut = row => {
    const payload = row.payload || {};
    const expired = row.status === 'ACTIVE' && Date.parse(payload.expiresAt) <= Date.now();
    return {
      id: row.id, serial: payload.serial, userId: payload.userId, name: payload.name, email: payload.email, role: payload.role, team: payload.team || null,
      issuedAt: payload.issuedAt, expiresAt: payload.expiresAt, issuedBy: row.owner_name, status: expired ? 'EXPIRED' : row.status,
      hasPhoto: Boolean(row.has_photo ?? payload.photo),
      verifyToken: signCard(row.id, payload.serial),
    };
  };
  // The card photo is a small data URL kept with the card (a snapshot at issue time, so later profile changes do not alter a
  // credential). Lists leave it out; it is fetched per card, and verification returns it so the checker can compare faces.
  const PHOTO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
  const PHOTO_MAX = 400_000;
  const cleanPhoto = value => (typeof value === 'string' && value.length <= PHOTO_MAX && PHOTO.test(value) ? value : null);
  const LIST_COLUMNS = `id,owner_name,payload - 'photo' AS payload,(payload ? 'photo') AS has_photo,status,created_at`;

  router.get('/operations/staff-center/id-cards', ...route(async (_req, res) => {
    const rows = (await database.query(
      `SELECT ${LIST_COLUMNS} FROM operations_records WHERE kind='staff_id_card' ORDER BY created_at DESC LIMIT 500`)).rows;
    res.json({cards: rows.map(cardOut)});
  }));

  // Verification answers with the card's status AND the holder's live account status: a card stops verifying the moment the
  // person is suspended, loses their staff role or is deleted, even before anyone revokes it. Every check is audited.
  router.get('/operations/staff-center/id-cards/verify', ...route(async (req, res) => {
    let row;
    let lookedUp;
    if (req.query.token !== undefined) {
      const token = String(req.query.token).slice(0, 200);
      const id = tokenCardId(token);
      if (!id) throw fail('This QR code is not an iSaveCloud staff credential.');
      if (!cardKey()) throw Object.assign(fail('Card signing is not configured on this server.', 503), {responseCode: 'CARD_SIGNING_UNAVAILABLE'});
      row = (await database.query(`SELECT id,owner_name,payload,status,created_at FROM operations_records WHERE id=$1 AND kind='staff_id_card'`, [id])).rows[0];
      lookedUp = 'token';
      if (!row || !tokenMatches(token, row.id, row.payload?.serial)) {
        await audit(database, req, 'Staff ID card verification failed', id, {method: 'token', reason: 'signature'}).catch(() => {});
        return res.json({found: false, forged: true});
      }
    } else {
      const value = String(req.query.serial || '').trim().toUpperCase().slice(0, 32);
      if (!/^ISC-[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(value)) throw fail('Enter a serial in the form ISC-XXXXX-XXXXX.');
      row = (await database.query(
        `SELECT id,owner_name,payload,status,created_at FROM operations_records WHERE kind='staff_id_card' AND payload->>'serial'=$1 LIMIT 1`, [value])).rows[0];
      lookedUp = 'serial';
      if (!row) {
        await audit(database, req, 'Staff ID card verification failed', value, {method: 'serial', reason: 'unknown serial'}).catch(() => {});
        return res.json({found: false, serial: value});
      }
    }
    const card = cardOut(row);
    const holder = (await database.query(
      `SELECT UPPER(COALESCE(role,'USER')) AS role,COALESCE(operations_suspended,false) AS suspended,account_deleted_at IS NOT NULL AS deleted FROM users WHERE id::text=$1`,
      [String(card.userId)])).rows[0];
    const account = !holder || holder.deleted ? {active: false, reason: 'The account no longer exists.'}
      : holder.suspended ? {active: false, reason: 'The account is suspended.'}
      : !STAFF_ROLES.includes(holder.role) ? {active: false, reason: 'The person no longer has a staff role.'}
      : {active: true, reason: null, role: holder.role};
    const valid = card.status === 'ACTIVE' && account.active;
    await audit(database, req, valid ? 'Staff ID card verified' : 'Staff ID card verification failed', card.userId, {
      method: lookedUp, serial: card.serial, cardStatus: card.status, accountActive: account.active,
    }).catch(() => {});
    const {verifyToken: _omit, ...shown} = card;
    res.json({found: true, valid, account, card: {...shown, photo: row.payload?.photo || null}});
  }));

  router.get('/operations/staff-center/id-cards/:id/photo', ...route(async (req, res) => {
    const row = (await database.query(
      `SELECT payload->>'photo' AS photo FROM operations_records WHERE id=$1 AND kind='staff_id_card'`, [String(req.params.id).slice(0, 64)])).rows[0];
    if (!row) throw fail('Card not found.', 404);
    res.json({photo: row.photo || null});
  }));

  router.post('/operations/staff-center/id-cards', ...route(async (req, res) => {
    const settings = await staffSettings.load();
    const card = await transaction(async db => {
      const target = await staffTarget(db, req, req.body?.userId);
      if (target.suspended) throw fail('Restore this account before issuing it an ID card.');
      let photo = null;
      if (req.body?.photo != null) {
        photo = cleanPhoto(req.body.photo);
        if (!photo) throw fail('Use a PNG, JPEG or WebP photo under 300 KB.');
      } else {
        // Default to the person's profile photo when they have one.
        const avatar = (await db.query(`SELECT to_jsonb(u)->>'avatar_url' AS avatar FROM users u WHERE id::text=$1`, [target.id])).rows[0]?.avatar;
        photo = cleanPhoto(avatar);
      }
      const team = (await db.query(`SELECT t.name FROM operations_user_teams ut JOIN operations_teams t ON t.id=ut.team_id WHERE ut.user_id=$1`, [target.id])).rows[0]?.name || null;
      // One live card per person: issuing a new card supersedes the previous one.
      await db.query(`UPDATE operations_records SET status='SUPERSEDED' WHERE kind='staff_id_card' AND status='ACTIVE' AND payload->>'userId'=$1`, [target.id]);
      const issuedAt = new Date();
      const payload = {
        userId: target.id, serial: serial(), name: target.name, email: target.email, role: target.role, team,
        issuedAt: issuedAt.toISOString(), expiresAt: new Date(issuedAt.getTime() + settings.idCardValidityDays * 86_400_000).toISOString(),
        ...(photo ? {photo} : {}),
      };
      const id = crypto.randomUUID();
      const row = (await db.query(
        `INSERT INTO operations_records(id,kind,owner_id,owner_name,payload,status) VALUES($1,'staff_id_card',$2,$3,$4,'ACTIVE') RETURNING id,owner_name,payload,status,created_at`,
        [id, actor(req), req.user.full_name || req.user.name || 'Administrator', JSON.stringify(payload)])).rows[0];
      await audit(db, req, 'Staff ID card issued', target.id, {serial: payload.serial, expiresAt: payload.expiresAt, photo: Boolean(photo)});
      return cardOut(row);
    });
    res.status(201).json({card});
  }, true));

  router.post('/operations/staff-center/id-cards/:id/revoke', ...route(async (req, res) => {
    const card = await transaction(async db => {
      const row = (await db.query(
        `UPDATE operations_records SET status='REVOKED' WHERE id=$1 AND kind='staff_id_card' AND status='ACTIVE' RETURNING ${LIST_COLUMNS}`, [String(req.params.id).slice(0, 64)])).rows[0];
      if (!row) throw fail('That card is not active.', 404);
      await audit(db, req, 'Staff ID card revoked', row.payload?.userId || row.id, {serial: row.payload?.serial});
      return cardOut(row);
    });
    res.json({card});
  }, true));

  // ---------------------------------------------------------------- teams (create already exists: POST /operations/teams)
  router.patch('/operations/teams/:id', ...route(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 80) throw fail('Enter a team name of up to 80 characters.');
    await transaction(async db => {
      const row = (await db.query('UPDATE operations_teams SET name=$1 WHERE id=$2 RETURNING id', [name, String(req.params.id).slice(0, 64)])).rows[0];
      if (!row) throw fail('Team not found.', 404);
      await audit(db, req, 'Team renamed', row.id, {name});
    });
    res.json({id: req.params.id, name});
  }, true));

  router.delete('/operations/teams/:id', ...route(async (req, res) => {
    const removed = await transaction(async db => {
      const members = (await db.query('SELECT count(*)::int AS count FROM operations_user_teams WHERE team_id=$1', [String(req.params.id).slice(0, 64)])).rows[0]?.count || 0;
      const row = (await db.query('DELETE FROM operations_teams WHERE id=$1 RETURNING id,name', [String(req.params.id).slice(0, 64)])).rows[0];
      if (!row) throw fail('Team not found.', 404);
      await audit(db, req, 'Team deleted', row.id, {name: row.name, membersUnassigned: members});
      return members;
    });
    res.json({deleted: true, membersUnassigned: removed});
  }, true));
}

module.exports = {registerStaffCenter, createStaffSettings, DEFAULT_STAFF_SETTINGS, STAFF_ROLES, AUTO_ASSIGN_MODES, ACCESS_REVIEW_DAYS};
