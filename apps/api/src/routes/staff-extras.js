'use strict';
/**
 * Staff User Mgt, connected to customers and to administrators. Registered on the operations router, so every route
 * shares its authentication, department permissions, MFA policy, audit trail and error handling.
 *
 * Staff-facing (top-level paths map to the "support" permission every staff member has; each returns the caller's own data):
 *   GET  /operations/my-customers                       customers from the caller's tickets (masked), lookups, requests, satisfaction
 *   GET  /operations/customer-notes/:customerId         internal notes on a customer the caller is working with
 *   POST /operations/customer-notes/:customerId         add a note {body, pinned}
 *   DELETE /operations/customer-notes/note/:id          remove a note (its author, or an administrator)
 *   POST /operations/customer-requests                  ask an administrator to act on a customer {customerId, kind, reason, ticketRef}
 *   GET  /operations/customer-requests?scope=mine|all   the caller's requests; administrators may ask for all
 *   POST /operations/customer-requests/:id/decision     approve (and carry out) or reject (administrators, never their own)
 *   GET  /operations/staff-presence                     who is available, busy or away, and online now
 *   GET  /operations/my-feedback                        goals, notes and praise from administrators, and the caller's satisfaction
 *   POST /operations/my-feedback/:id/ack|done           acknowledge a note / mark a goal done
 *   GET  /operations/my-onboarding                      the caller's onboarding checklist and access-review status
 *   GET  /operations/my-announcements                   live announcements, with the caller's read state
 *   POST /operations/my-announcements/:id/read          mark one read
 *   GET  /operations/staff-badges                       counts for the section badges
 *
 * Administrators (staff-center/* maps to the "directory" permission; changes are administrator-only):
 *   POST /operations/staff-center/auto-assign/run       assign the unassigned queue now
 *   GET  /operations/staff-center/satisfaction?days=    customer ratings per staff member
 *   GET/POST /operations/staff-center/feedback, DELETE /operations/staff-center/feedback/:id
 *   GET  /operations/staff-center/access-reviews        due and overdue reviews (runs the automatic removal first)
 *   POST /operations/staff-center/access-reviews/:userId {decision: confirm|revoke}   Super Admin only
 *   GET  /operations/staff-center/lifecycle             onboarding checklist per staff member
 *   POST /operations/staff-center/lifecycle/:userId/check {item, done}
 *   POST /operations/staff-center/offboard/:userId      suspend, revoke ID cards and sessions, clear permissions, reassign tickets
 *   GET/POST /operations/staff-center/announcements, POST /operations/staff-center/announcements/:id/archive
 *   GET  /operations/staff-center/alerts, POST /operations/staff-center/alerts/ack
 *
 * Customers:
 *   GET  /support/ticket-ratings, POST /support/tickets/:id/rating {rating: 1|-1, comment}   rate a solved request
 */
const crypto = require('crypto');

const CLOSED = ['resolved', 'closed', 'done', 'cancelled'];
const REQUEST_KINDS = Object.freeze({
  password_reset: 'Send a password-reset email',
  sign_out_all: 'Sign out of every device',
  suspend: 'Suspend the account',
  unsuspend: 'Unsuspend (unlock) the account',
});
const FEEDBACK_KINDS = ['goal', 'note', 'praise'];
const ANNOUNCEMENT_TONES = ['info', 'warning', 'success'];
const MANUAL_CHECKS = Object.freeze({training: 'Support training completed', policy: 'Security & privacy policy acknowledged'});
const REVIEW_GRACE_DAYS = 14;
const ONLINE_MINUTES = 15;
const DAY = 86_400_000;

const maskEmail = email => {
  const [name, domain] = String(email || '').split('@');
  if (!domain) return '••••';
  return `${name.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
};
const maskName = name => String(name || 'Customer').trim().split(/\s+/).map((part, index) => (index === 0 ? part : `${part.slice(0, 1)}.`)).join(' ');
const maskId = id => (String(id).length > 8 ? `${String(id).slice(0, 4)}••••${String(id).slice(-4)}` : '••••');
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);

function localHour(date, timeZone) {
  try {
    return Number(new Intl.DateTimeFormat('en-US', {timeZone, hour: 'numeric', hourCycle: 'h23'}).format(date));
  } catch {
    return new Date(date).getUTCHours();
  }
}

function registerStaffExtras(router, ctx) {
  const {database, route, transaction, audit, fail, actor, isSuperAdmin, staffSettings, authenticate, ensure, text} = ctx;
  const role = req => String(req.user?.role || '').toUpperCase();
  const isAdminReq = req => ['ADMIN', 'SUPER_ADMIN'].includes(role(req));
  const me = req => actor(req);
  const myName = req => req.user?.full_name || req.user?.name || req.user?.email || 'Staff';
  const systemAudit = (db, action, target, detail) =>
    db.query(`INSERT INTO operations_audit(id,actor_id,actor_name,action,target,detail) VALUES($1,'system','System',$2,$3,$4)`,
      [crypto.randomUUID(), action, String(target).slice(0, 200), JSON.stringify(detail || {})]);

  /** A customer (role USER) account, not deleted. */
  const customer = async (db, id) => {
    const row = (await db.query(
      `SELECT id::text AS id,email,COALESCE(full_name,name,'Customer') AS name,COALESCE(operations_suspended,false) AS suspended,UPPER(COALESCE(role,'USER')) AS role
       FROM users WHERE id::text=$1 AND account_deleted_at IS NULL`, [String(id || '').slice(0, 150)])).rows[0];
    if (!row) throw fail('Customer account not found.', 404);
    if (row.role !== 'USER') throw fail('Notes and requests are for customer accounts; this account belongs to staff.', 404);
    return row;
  };
  /** Staff may work with a customer they have a ticket for, or one whose identity they verified in the last 15 minutes. */
  const assertWorkingWith = async (req, customerId) => {
    if (isAdminReq(req)) return;
    const [ticket, grant] = await Promise.all([
      database.query(`SELECT 1 FROM support_tickets WHERE user_id=$1 AND assignee_id=$2 LIMIT 1`, [customerId, me(req)]),
      database.query(`SELECT 1 FROM operations_lookup_grants WHERE user_id=$1 AND staff_id=$2 AND expires_at>NOW() LIMIT 1`, [customerId, me(req)]),
    ]);
    if (!ticket.rows.length && !grant.rows.length) {
      throw fail('Open this customer from one of your tickets, or verify their identity in Customer lookup first.', 403);
    }
  };
  /** A staff-role account for an administrator action. Administrators' accounts need a Super Admin. */
  const staffTarget = async (db, req, id) => {
    const row = (await db.query(
      `SELECT id::text AS id,email,COALESCE(full_name,name,'Staff') AS name,UPPER(COALESCE(role,'USER')) AS role,COALESCE(operations_suspended,false) AS suspended
       FROM users WHERE id::text=$1 AND account_deleted_at IS NULL FOR UPDATE`, [String(id || '').slice(0, 64)])).rows[0];
    if (!row || !['SUPER_ADMIN', 'ADMIN', 'DATABASE_ADMIN', 'STAFF'].includes(row.role)) throw fail('Staff account not found.', 404);
    if (row.role !== 'STAFF' && !isSuperAdmin(req)) throw fail('Only a Super Admin can do this to an administrator account.', 403);
    return row;
  };
  const staffList = async (db = database) => (await db.query(
    `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,u.email) AS name,UPPER(COALESCE(u.role,'USER')) AS role,
       COALESCE(u.operations_suspended,false) AS suspended,COALESCE(to_jsonb(u)->'operations_permissions','[]'::jsonb) AS permissions,
       COALESCE(to_jsonb(u)->>'created_at',to_jsonb(u)->>'createdAt') AS "createdAt",t.name AS team
     FROM users u LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text LEFT JOIN operations_teams t ON t.id=ut.team_id
     WHERE u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN','DATABASE_ADMIN')
     ORDER BY 3`)).rows;

  // ================================================================ customers (#1, #2, #3, #4, #5)
  router.get('/operations/my-customers', ...route(async (req, res) => {
    const mine = (await database.query(
      `SELECT u.id::text AS id,u.email,COALESCE(u.full_name,u.name,'Customer') AS name,COALESCE(u.plan_id,'free') AS plan,
         count(t.id)::int AS tickets,
         count(t.id) FILTER (WHERE t.resolved_at IS NULL AND LOWER(COALESCE(t.status,'open')) <> ALL($2))::int AS open,
         max(t.updated_at) AS "lastContact",
         (array_agg(t.subject ORDER BY t.updated_at DESC))[1] AS "lastSubject",
         count(r.ticket_id) FILTER (WHERE r.rating=1)::int AS up,count(r.ticket_id) FILTER (WHERE r.rating=-1)::int AS down,
         (SELECT count(*)::int FROM operations_customer_notes n WHERE n.customer_id=u.id::text AND n.deleted_at IS NULL) AS notes,
         (SELECT bool_or(n.pinned) FROM operations_customer_notes n WHERE n.customer_id=u.id::text AND n.deleted_at IS NULL) AS flagged
       FROM support_tickets t JOIN users u ON u.id::text=t.user_id
       LEFT JOIN operations_ticket_ratings r ON r.ticket_id=t.id
       WHERE t.assignee_id=$1 AND u.account_deleted_at IS NULL AND UPPER(COALESCE(u.role,'USER'))='USER' -- customers only, never staff accounts
       GROUP BY u.id ORDER BY max(t.updated_at) DESC LIMIT 200`, [me(req), CLOSED])).rows;
    const lookups = (await database.query(
      `SELECT g.id,g.user_id AS "customerId",g.method,g.reference,g.created_at AS "createdAt",g.expires_at AS "expiresAt",
         u.email,COALESCE(u.full_name,u.name,'Customer') AS name
       FROM operations_lookup_grants g LEFT JOIN users u ON u.id::text=g.user_id
       WHERE g.staff_id=$1 ORDER BY g.created_at DESC LIMIT 25`, [me(req)])).rows;
    const rated = (await database.query(
      `SELECT count(*) FILTER (WHERE rating=1)::int AS up,count(*) FILTER (WHERE rating=-1)::int AS down
       FROM operations_ticket_ratings WHERE staff_id=$1 AND created_at > NOW() - INTERVAL '90 days'`, [me(req)])).rows[0];
    res.json({
      customers: mine.map(row => ({
        id: row.id, reference: maskId(row.id), name: maskName(row.name), email: maskEmail(row.email), plan: row.plan,
        tickets: row.tickets, open: row.open, lastContact: row.lastContact, lastSubject: row.lastSubject,
        rating: {up: row.up, down: row.down}, notes: row.notes, flagged: Boolean(row.flagged),
      })),
      lookups: lookups.map(row => ({
        id: row.id, customerId: row.customerId, reference: maskId(row.customerId), name: maskName(row.name), email: maskEmail(row.email),
        method: row.method, ticketRef: row.reference, createdAt: row.createdAt, expiresAt: row.expiresAt, active: new Date(row.expiresAt).getTime() > Date.now(),
      })),
      satisfaction: {up: rated.up, down: rated.down, percent: percent(rated.up, rated.up + rated.down), days: 90},
      requestKinds: REQUEST_KINDS,
    });
  }));

  router.get('/operations/customer-notes/:customerId', ...route(async (req, res) => {
    const target = await customer(database, req.params.customerId);
    await assertWorkingWith(req, target.id);
    const notes = (await database.query(
      `SELECT id,author_id AS "authorId",author_name AS "authorName",body,pinned,created_at AS "createdAt"
       FROM operations_customer_notes WHERE customer_id=$1 AND deleted_at IS NULL ORDER BY pinned DESC,created_at DESC LIMIT 100`, [target.id])).rows;
    res.json({customer: {id: target.id, reference: maskId(target.id), name: maskName(target.name)}, notes: notes.map(note => ({...note, mine: note.authorId === me(req)}))});
  }));

  router.post('/operations/customer-notes/:customerId', ...route(async (req, res) => {
    const target = await customer(database, req.params.customerId);
    await assertWorkingWith(req, target.id);
    const body = text(req.body?.body, 1000, 'note');
    const pinned = req.body?.pinned === true;
    const note = await transaction(async db => {
      const id = crypto.randomUUID();
      const row = (await db.query(
        `INSERT INTO operations_customer_notes(id,customer_id,author_id,author_name,body,pinned) VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,author_id AS "authorId",author_name AS "authorName",body,pinned,created_at AS "createdAt"`,
        [id, target.id, me(req), myName(req), body, pinned])).rows[0];
      await audit(db, req, 'Customer note added', target.id, {noteId: id, pinned});
      return row;
    });
    res.status(201).json({note: {...note, mine: true}});
  }));

  router.delete('/operations/customer-notes/note/:id', ...route(async (req, res) => {
    await transaction(async db => {
      const note = (await db.query(`SELECT id,customer_id,author_id FROM operations_customer_notes WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, [req.params.id])).rows[0];
      if (!note) throw fail('Note not found.', 404);
      if (note.author_id !== me(req) && !isAdminReq(req)) throw fail('Only the note’s author or an administrator can remove it.', 403);
      await db.query(`UPDATE operations_customer_notes SET deleted_at=NOW() WHERE id=$1`, [note.id]);
      await audit(db, req, 'Customer note removed', note.customer_id, {noteId: note.id});
    });
    res.json({removed: true});
  }));

  const requestOut = row => ({
    id: row.id, kind: row.kind, kindLabel: REQUEST_KINDS[row.kind] || row.kind, customerId: row.customer_id, reference: maskId(row.customer_id),
    customerName: maskName(row.customer_name), customerEmail: maskEmail(row.customer_email), ticketRef: row.ticket_ref, reason: row.reason,
    requestedBy: row.requested_by, requestedByName: row.requested_by_name, status: row.status, decidedByName: row.decided_by_name,
    decidedAt: row.decided_at, decisionNote: row.decision_note, result: row.result, createdAt: row.created_at,
  });
  const requestSelect = `SELECT r.*,u.email AS customer_email,COALESCE(u.full_name,u.name,'Customer') AS customer_name
    FROM operations_customer_requests r LEFT JOIN users u ON u.id::text=r.customer_id`;

  router.post('/operations/customer-requests', ...route(async (req, res) => {
    const body = req.body || {};
    if (!Object.prototype.hasOwnProperty.call(REQUEST_KINDS, body.kind)) throw fail('Choose what you want an administrator to do.');
    const reason = text(body.reason, 500, 'reason');
    const ticketRef = body.ticketRef ? text(String(body.ticketRef), 40, 'ticket reference') : null;
    const target = await customer(database, body.customerId);
    await assertWorkingWith(req, target.id);
    const created = await transaction(async db => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customer-request:${target.id}:${body.kind}`]);
      const open = (await db.query(`SELECT 1 FROM operations_customer_requests WHERE customer_id=$1 AND kind=$2 AND status='PENDING'`, [target.id, body.kind])).rows[0];
      if (open) throw fail('The same request for this customer is already waiting for an administrator.', 409);
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO operations_customer_requests(id,kind,customer_id,ticket_ref,reason,requested_by,requested_by_name) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [id, body.kind, target.id, ticketRef, reason, me(req), myName(req)]);
      await audit(db, req, 'Customer action requested', target.id, {requestId: id, kind: body.kind, ticketRef});
      return (await db.query(`${requestSelect} WHERE r.id=$1`, [id])).rows[0];
    });
    res.status(201).json({request: requestOut(created)});
  }));

  router.get('/operations/customer-requests', ...route(async (req, res) => {
    const all = req.query.scope === 'all';
    if (all && !isAdminReq(req)) throw fail('Only administrators can see every request.', 403);
    const rows = (await database.query(
      `${requestSelect} ${all ? '' : 'WHERE r.requested_by=$1'} ORDER BY (r.status='PENDING') DESC,r.created_at DESC LIMIT 200`,
      all ? [] : [me(req)])).rows;
    res.json({requests: rows.map(requestOut), kinds: REQUEST_KINDS});
  }));

  router.post('/operations/customer-requests/:id/decision', ...route(async (req, res) => {
    const decision = req.body?.decision;
    if (!['APPROVED', 'REJECTED'].includes(decision)) throw fail('Choose Approve or Reject.');
    const note = req.body?.note ? text(req.body.note, 500, 'note') : null;
    let resetEmail = null;
    if (decision === 'APPROVED') {
      const pending = (await database.query(`SELECT kind FROM operations_customer_requests WHERE id=$1`, [req.params.id])).rows[0];
      if (pending?.kind === 'password_reset') {
        try { require('../lib/password-recovery').deliveryConfig(); } catch {
          throw Object.assign(fail('Password-reset email is not configured on this server, so this request cannot be carried out yet. It stays pending.', 503), {responseCode: 'PASSWORD_RESET_UNAVAILABLE'});
        }
      }
    }
    const updated = await transaction(async db => {
      const row = (await db.query(`SELECT * FROM operations_customer_requests WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!row) throw fail('Request not found.', 404);
      if (row.status !== 'PENDING') throw fail('This request has already been decided.', 409);
      if (row.requested_by === me(req)) throw fail('Another administrator must decide your own request.', 403);
      let result = null;
      if (decision === 'APPROVED') {
        const target = await customer(db, row.customer_id);
        if (row.kind === 'sign_out_all') {
          const done = await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL`, [target.id]);
          result = `Signed out of ${done.rowCount} session${done.rowCount === 1 ? '' : 's'}.`;
        } else if (row.kind === 'suspend') {
          await db.query(`UPDATE users SET operations_suspended=true WHERE id::text=$1`, [target.id]);
          const done = await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL`, [target.id]);
          result = `Account suspended; ${done.rowCount} session${done.rowCount === 1 ? '' : 's'} signed out.`;
        } else if (row.kind === 'unsuspend') {
          await db.query(`UPDATE users SET operations_suspended=false WHERE id::text=$1`, [target.id]);
          result = 'Account unsuspended.';
        } else if (row.kind === 'password_reset') {
          resetEmail = String(target.email).toLowerCase();
          result = 'Password-reset email sent to the customer.';
        }
      }
      await db.query(
        `UPDATE operations_customer_requests SET status=$2,decided_by=$3,decided_by_name=$4,decided_at=NOW(),decision_note=$5,result=$6 WHERE id=$1`,
        [row.id, decision, me(req), myName(req), note, result]);
      await audit(db, req, decision === 'APPROVED' ? 'Customer action approved' : 'Customer action rejected', row.customer_id, {requestId: row.id, kind: row.kind, result});
      return (await db.query(`${requestSelect} WHERE r.id=$1`, [row.id])).rows[0];
    });
    // The customer receives the link at their own address; nobody on staff sees the token.
    if (resetEmail) await require('./auth').passwordRecovery.request(resetEmail);
    res.json({request: requestOut(updated)});
  }, true));

  // Customers rate a solved request (👍/👎); the rating is credited to the staff member it was assigned to.
  router.get('/support/ticket-ratings', authenticate, async (req, res) => {
    try {
      await ensure();
      const userId = String(req.auth?.userId || req.user?.id || '');
      const rows = (await database.query(`SELECT ticket_id AS "ticketId",rating,comment FROM operations_ticket_ratings WHERE user_id=$1`, [userId])).rows;
      res.set('Cache-Control', 'private, no-store').json({ratings: rows});
    } catch {
      res.status(503).json({error: 'Ratings are unavailable right now.'});
    }
  });
  router.post('/support/tickets/:id/rating', authenticate, async (req, res) => {
    try {
      await ensure();
      const userId = String(req.auth?.userId || req.user?.id || '');
      const rating = Number(req.body?.rating);
      if (![1, -1].includes(rating)) return res.status(400).json({error: 'Choose thumbs up or thumbs down.'});
      const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) || null : null;
      const ticket = (await database.query(
        `SELECT id,assignee_id,LOWER(COALESCE(status,'open')) AS status,resolved_at FROM support_tickets WHERE id=$1 AND user_id=$2`,
        [String(req.params.id), userId])).rows[0];
      if (!ticket) return res.status(404).json({error: 'Support request not found.'});
      if (!ticket.resolved_at && !CLOSED.includes(ticket.status)) return res.status(409).json({error: 'You can rate a request once it is solved.'});
      await database.query(
        `INSERT INTO operations_ticket_ratings(ticket_id,user_id,staff_id,rating,comment) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(ticket_id) DO UPDATE SET rating=EXCLUDED.rating,comment=EXCLUDED.comment,created_at=NOW()`,
        [ticket.id, userId, ticket.assignee_id, rating, comment]);
      res.json({ticketId: ticket.id, rating, comment});
    } catch {
      res.status(503).json({error: 'Your rating could not be saved. Please retry.'});
    }
  });

  router.get('/operations/staff-center/satisfaction', ...route(async (req, res) => {
    const days = [30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
    const rows = (await database.query(
      `SELECT r.staff_id AS "staffId",COALESCE(u.full_name,u.name,u.email,'Unassigned') AS name,
         count(*) FILTER (WHERE r.rating=1)::int AS up,count(*) FILTER (WHERE r.rating=-1)::int AS down
       FROM operations_ticket_ratings r LEFT JOIN users u ON u.id::text=r.staff_id
       WHERE r.created_at > NOW() - make_interval(days => $1::int) GROUP BY 1,2 ORDER BY 2`, [days])).rows;
    const comments = (await database.query(
      `SELECT r.ticket_id AS "ticketId",t.ticket_no AS "no",r.rating,r.comment,r.created_at AS "createdAt",COALESCE(u.full_name,u.name,u.email) AS "staffName"
       FROM operations_ticket_ratings r LEFT JOIN support_tickets t ON t.id=r.ticket_id LEFT JOIN users u ON u.id::text=r.staff_id
       WHERE r.comment IS NOT NULL AND r.created_at > NOW() - make_interval(days => $1::int) ORDER BY r.created_at DESC LIMIT 20`, [days])).rows;
    const up = rows.reduce((sum, row) => sum + row.up, 0);
    const down = rows.reduce((sum, row) => sum + row.down, 0);
    res.json({
      days,
      team: {up, down, percent: percent(up, up + down)},
      people: rows.map(row => ({...row, percent: percent(row.up, row.up + row.down)})),
      comments,
    });
  }));

  // ================================================================ availability and automatic assignment (#6, #7)
  const presence = async () => {
    const rows = (await database.query(
      `SELECT u.id::text AS id,COALESCE(u.full_name,u.name,u.email) AS name,UPPER(COALESCE(u.role,'USER')) AS role,
         COALESCE(s.status,'AVAILABLE') AS status,s.updated_at AS "statusSince",
         (SELECT max(COALESCE(a.last_used_at,a.created_at)) FROM auth_sessions a WHERE a."userId"::text=u.id::text AND a.revoked_at IS NULL) AS "lastSeen",
         (SELECT count(*)::int FROM support_tickets t WHERE t.assignee_id=u.id::text AND t.resolved_at IS NULL AND LOWER(COALESCE(t.status,'open')) <> ALL($1)) AS "openTickets"
       FROM users u LEFT JOIN operations_staff_status s ON s.user_id=u.id::text
       WHERE u.account_deleted_at IS NULL AND COALESCE(u.operations_suspended,false)=false AND UPPER(COALESCE(u.role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN')
       ORDER BY 2`, [CLOSED])).rows;
    return rows.map(row => ({...row, online: Boolean(row.lastSeen && Date.now() - new Date(row.lastSeen).getTime() < ONLINE_MINUTES * 60_000)}));
  };

  /** Give each unassigned open ticket to an available, online staff member. Returns what was assigned. */
  const autoAssign = async (mode, req = null) => {
    if (!['round_robin', 'least_busy'].includes(mode)) return [];
    return transaction(async db => {
      await db.query('SELECT pg_advisory_xact_lock(60421077)'); // one assigner at a time across API processes
      const people = (await presence()).filter(person => person.role === 'STAFF' && person.status === 'AVAILABLE' && person.online);
      if (!people.length) return [];
      const tickets = (await db.query(
        `SELECT id,ticket_no AS "no",subject FROM support_tickets WHERE assignee_id IS NULL AND resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($1)
         ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`, [CLOSED])).rows;
      if (!tickets.length) return [];
      const load = new Map(people.map(person => [person.id, person.openTickets]));
      const order = people.map(person => person.id).sort();
      const cursorRow = (await db.query(`SELECT value FROM operations_settings WHERE key='auto_assign_cursor'`)).rows[0];
      let cursor = order.indexOf(cursorRow?.value?.last);
      const assigned = [];
      for (const ticket of tickets) {
        let pick;
        if (mode === 'least_busy') pick = [...order].sort((a, b) => load.get(a) - load.get(b) || a.localeCompare(b))[0];
        else { cursor = (cursor + 1) % order.length; pick = order[cursor]; }
        const done = await db.query(`UPDATE support_tickets SET assignee_id=$2,updated_at=NOW() WHERE id=$1 AND assignee_id IS NULL`, [ticket.id, pick]);
        if (!done.rowCount) continue;
        load.set(pick, load.get(pick) + 1);
        const person = people.find(candidate => candidate.id === pick);
        assigned.push({ticketId: ticket.id, no: ticket.no, subject: ticket.subject, staffId: pick, staffName: person?.name});
        const detail = {ticketId: ticket.id, assignee: pick, mode};
        if (req) await audit(db, req, 'Ticket auto-assigned', ticket.id, detail);
        else await systemAudit(db, 'Ticket auto-assigned', ticket.id, detail);
      }
      if (mode === 'round_robin' && cursor >= 0) {
        await db.query(`INSERT INTO operations_settings(key,value,updated_by) VALUES('auto_assign_cursor',$1,'system') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`,
          [JSON.stringify({last: order[cursor]})]);
      }
      return assigned;
    });
  };
  // Background assigner: every minute while a mode is on (never in tests, never keeps the process alive).
  if (process.env.NODE_ENV !== 'test' && process.env.STAFF_AUTO_ASSIGN_DISABLED !== 'true') {
    const timer = setInterval(() => {
      ensure()
        .then(() => staffSettings.load())
        .then(settings => (settings.autoAssign && settings.autoAssign !== 'off' ? autoAssign(settings.autoAssign) : []))
        .catch(() => {});
    }, 60_000);
    timer.unref?.();
  }

  router.get('/operations/staff-presence', ...route(async (req, res) => {
    const [people, settings, unassigned] = await Promise.all([
      presence(),
      staffSettings.load(),
      database.query(`SELECT count(*)::int AS n FROM support_tickets WHERE assignee_id IS NULL AND resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($1)`, [CLOSED]),
    ]);
    res.json({
      people: people.map(person => ({...person, me: person.id === me(req)})),
      autoAssign: settings.autoAssign || 'off',
      unassignedOpen: unassigned.rows[0].n,
      onlineMinutes: ONLINE_MINUTES,
    });
  }));

  router.post('/operations/staff-center/auto-assign/run', ...route(async (req, res) => {
    const settings = await staffSettings.load();
    const mode = ['round_robin', 'least_busy'].includes(req.body?.mode) ? req.body.mode : settings.autoAssign;
    if (!['round_robin', 'least_busy'].includes(mode)) throw fail('Choose Round robin or Least busy, or turn automatic assignment on in Settings.');
    const assigned = await autoAssign(mode, req);
    res.json({assigned, mode});
  }, true));

  // ================================================================ coaching: goals, notes and praise (#8)
  const feedbackOut = row => ({
    id: row.id, staffId: row.staff_id, staffName: row.staff_name, authorName: row.author_name, kind: row.kind, body: row.body,
    dueOn: row.due_on, doneAt: row.done_at, acknowledgedAt: row.acknowledged_at, createdAt: row.created_at,
  });
  router.get('/operations/my-feedback', ...route(async (req, res) => {
    const rows = (await database.query(
      `SELECT * FROM operations_staff_feedback WHERE staff_id=$1 AND deleted_at IS NULL ORDER BY (done_at IS NULL AND kind='goal') DESC,created_at DESC LIMIT 100`, [me(req)])).rows;
    const rated = (await database.query(
      `SELECT count(*) FILTER (WHERE rating=1)::int AS up,count(*) FILTER (WHERE rating=-1)::int AS down
       FROM operations_ticket_ratings WHERE staff_id=$1 AND created_at > NOW() - INTERVAL '90 days'`, [me(req)])).rows[0];
    res.json({feedback: rows.map(feedbackOut), satisfaction: {...rated, percent: percent(rated.up, rated.up + rated.down), days: 90}});
  }));
  for (const [action, column, label] of [['ack', 'acknowledged_at', 'Coaching note acknowledged'], ['done', 'done_at', 'Goal marked done']]) {
    router.post(`/operations/my-feedback/:id/${action}`, ...route(async (req, res) => {
      await transaction(async db => {
        const row = (await db.query(`SELECT id,kind FROM operations_staff_feedback WHERE id=$1 AND staff_id=$2 AND deleted_at IS NULL FOR UPDATE`, [req.params.id, me(req)])).rows[0];
        if (!row) throw fail('Item not found.', 404);
        if (action === 'done' && row.kind !== 'goal') throw fail('Only goals can be marked done.');
        await db.query(`UPDATE operations_staff_feedback SET ${column}=COALESCE(${column},NOW()),acknowledged_at=COALESCE(acknowledged_at,NOW()) WHERE id=$1`, [row.id]);
        await audit(db, req, label, row.id, {});
      });
      res.json({ok: true});
    }));
  }
  router.get('/operations/staff-center/feedback', ...route(async (req, res) => {
    const staffId = req.query.staffId ? String(req.query.staffId).slice(0, 64) : null;
    const rows = (await database.query(
      `SELECT f.*,COALESCE(u.full_name,u.name,u.email) AS staff_name FROM operations_staff_feedback f LEFT JOIN users u ON u.id::text=f.staff_id
       WHERE f.deleted_at IS NULL AND ($1::text IS NULL OR f.staff_id=$1) ORDER BY f.created_at DESC LIMIT 200`, [staffId])).rows;
    res.json({feedback: rows.map(feedbackOut)});
  }));
  router.post('/operations/staff-center/feedback', ...route(async (req, res) => {
    const body = req.body || {};
    if (!FEEDBACK_KINDS.includes(body.kind)) throw fail('Choose a goal, a note or praise.');
    const message = text(body.body, 1000, 'message');
    let dueOn = null;
    if (body.kind === 'goal' && body.dueOn) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.dueOn)) || Number.isNaN(Date.parse(body.dueOn))) throw fail('Enter a valid due date.');
      dueOn = body.dueOn;
    }
    const row = await transaction(async db => {
      const target = await staffTarget(db, req, body.staffId);
      if (target.id === me(req)) throw fail('You cannot add coaching for yourself.', 403);
      const id = crypto.randomUUID();
      await db.query(`INSERT INTO operations_staff_feedback(id,staff_id,author_id,author_name,kind,body,due_on) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [id, target.id, me(req), myName(req), body.kind, message, dueOn]);
      await audit(db, req, 'Staff coaching added', target.id, {feedbackId: id, kind: body.kind});
      return {...(await db.query(`SELECT * FROM operations_staff_feedback WHERE id=$1`, [id])).rows[0], staff_name: target.name};
    });
    res.status(201).json({feedback: feedbackOut(row)});
  }, true));
  router.delete('/operations/staff-center/feedback/:id', ...route(async (req, res) => {
    await transaction(async db => {
      const row = (await db.query(`UPDATE operations_staff_feedback SET deleted_at=NOW() WHERE id=$1 AND deleted_at IS NULL RETURNING staff_id`, [req.params.id])).rows[0];
      if (!row) throw fail('Item not found.', 404);
      await audit(db, req, 'Staff coaching removed', row.staff_id, {feedbackId: req.params.id});
    });
    res.json({removed: true});
  }, true));

  // ================================================================ access reviews (#9)
  const reviewState = async (db = database) => {
    const settings = await staffSettings.load();
    const period = settings.accessReviewDays || 90;
    const people = (await staffList(db)).filter(person => person.role === 'STAFF');
    const last = new Map((await db.query(
      `SELECT DISTINCT ON (staff_id) staff_id,decision,created_at,reviewer_name FROM operations_access_reviews ORDER BY staff_id,created_at DESC`)).rows
      .map(row => [row.staff_id, row]));
    return {settings, period, rows: people.map(person => {
      const review = last.get(person.id);
      const since = review ? new Date(review.created_at).getTime() : person.createdAt ? Date.parse(person.createdAt) : Date.now();
      const dueAt = new Date((Number.isFinite(since) ? since : Date.now()) + period * DAY);
      const daysLeft = Math.ceil((dueAt.getTime() - Date.now()) / DAY);
      return {
        id: person.id, name: person.name, email: person.email, team: person.team, suspended: person.suspended,
        permissions: Array.isArray(person.permissions) ? person.permissions : [],
        lastReviewedAt: review?.created_at || null, lastDecision: review?.decision || null, lastReviewer: review?.reviewer_name || null,
        dueAt: dueAt.toISOString(), daysLeft, state: daysLeft < 0 ? 'overdue' : daysLeft <= 14 ? 'due' : 'ok',
      };
    })};
  };
  /** Permissions nobody confirmed within the grace period after the due date are removed (when the setting is on). */
  const sweepReviews = async () => {
    const {settings, rows} = await reviewState();
    if (!settings.accessReviewAutoRemove) return 0;
    const lapsed = rows.filter(row => row.daysLeft < -REVIEW_GRACE_DAYS && row.permissions.length);
    for (const row of lapsed) {
      await transaction(async db => {
        await db.query(`UPDATE users SET operations_permissions='[]'::jsonb WHERE id::text=$1`, [row.id]);
        await db.query(`INSERT INTO operations_access_reviews(id,staff_id,reviewer_id,reviewer_name,decision,role,permissions,note) VALUES($1,$2,'system','System','auto_revoked','STAFF',$3,$4)`,
          [crypto.randomUUID(), row.id, JSON.stringify(row.permissions), `Not reviewed within ${REVIEW_GRACE_DAYS} days of the due date`]);
        await systemAudit(db, 'Staff permissions removed (access review lapsed)', row.id, {removed: row.permissions});
      });
    }
    return lapsed.length;
  };
  router.get('/operations/staff-center/access-reviews', ...route(async (req, res) => {
    const removed = await sweepReviews();
    const {settings, period, rows} = await reviewState();
    const history = (await database.query(
      `SELECT r.id,r.staff_id AS "staffId",COALESCE(u.full_name,u.name,u.email) AS "staffName",r.reviewer_name AS "reviewerName",r.decision,r.permissions,r.note,r.created_at AS "createdAt"
       FROM operations_access_reviews r LEFT JOIN users u ON u.id::text=r.staff_id ORDER BY r.created_at DESC LIMIT 30`)).rows;
    res.json({
      periodDays: period, graceDays: REVIEW_GRACE_DAYS, autoRemove: settings.accessReviewAutoRemove, removedNow: removed,
      canReview: isSuperAdmin(req), people: rows.sort((a, b) => a.daysLeft - b.daysLeft), history,
    });
  }));
  router.post('/operations/staff-center/access-reviews/:userId', ...route(async (req, res) => {
    if (!isSuperAdmin(req)) throw fail('Only a Super Admin can complete an access review.', 403);
    const decision = req.body?.decision;
    if (!['confirm', 'revoke'].includes(decision)) throw fail('Choose Confirm or Remove access.');
    const note = req.body?.note ? text(req.body.note, 500, 'note') : null;
    const result = await transaction(async db => {
      const target = await staffTarget(db, req, req.params.userId);
      if (target.id === me(req)) throw fail('You cannot review your own access.', 403);
      if (target.role !== 'STAFF') throw fail('Access reviews cover staff accounts.');
      const current = (await db.query(`SELECT COALESCE(to_jsonb(u)->'operations_permissions','[]'::jsonb) AS p FROM users u WHERE id::text=$1`, [target.id])).rows[0].p;
      if (decision === 'revoke') await db.query(`UPDATE users SET operations_permissions='[]'::jsonb WHERE id::text=$1`, [target.id]);
      await db.query(`INSERT INTO operations_access_reviews(id,staff_id,reviewer_id,reviewer_name,decision,role,permissions,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [crypto.randomUUID(), target.id, me(req), myName(req), decision === 'confirm' ? 'confirmed' : 'revoked', target.role, JSON.stringify(current), note]);
      await audit(db, req, decision === 'confirm' ? 'Staff access review confirmed' : 'Staff access removed in review', target.id, {permissions: current});
      return {decision, permissions: decision === 'confirm' ? current : []};
    });
    res.json(result);
  }));

  // ================================================================ onboarding and offboarding (#10)
  const checklist = async (ids, db = database) => {
    if (!ids.length) return new Map();
    const [cards, mfa, manual] = await Promise.all([
      db.query(`SELECT DISTINCT payload->>'userId' AS id FROM operations_records WHERE kind='staff_id_card' AND status='ACTIVE' AND payload->>'userId' = ANY($1)`, [ids]),
      db.query(`SELECT user_id::text AS id FROM user_mfa_settings WHERE enabled=true AND user_id::text = ANY($1)`, [ids]).catch(() => ({rows: []})),
      db.query(`SELECT user_id AS id,item,done_at FROM operations_staff_checklist WHERE user_id = ANY($1)`, [ids]),
    ]);
    const has = rows => new Set(rows.map(row => row.id));
    const cardSet = has(cards.rows);
    const mfaSet = has(mfa.rows);
    const manualMap = new Map();
    for (const row of manual.rows) manualMap.set(`${row.id}:${row.item}`, row.done_at);
    return {cardSet, mfaSet, manualMap};
  };
  const itemsFor = (person, sets) => {
    const items = [
      {key: 'idcard', label: 'Staff ID card issued', done: sets.cardSet.has(person.id), auto: true},
      {key: 'mfa', label: 'Two-step sign-in (MFA) turned on', done: sets.mfaSet.has(person.id), auto: true},
      {key: 'permissions', label: 'Department permissions set', done: person.role !== 'STAFF' || (Array.isArray(person.permissions) && person.permissions.length > 0), auto: true},
      {key: 'department', label: 'Assigned to a department', done: Boolean(person.team), auto: true},
      ...Object.entries(MANUAL_CHECKS).map(([key, label]) => ({key, label, done: sets.manualMap.has(`${person.id}:${key}`), doneAt: sets.manualMap.get(`${person.id}:${key}`) || null, auto: false})),
    ];
    return {items, done: items.filter(item => item.done).length, total: items.length};
  };
  router.get('/operations/my-onboarding', ...route(async (req, res) => {
    const person = (await staffList()).find(row => row.id === me(req));
    if (!person) throw fail('Staff account not found.', 404);
    const sets = await checklist([person.id]);
    const {rows, period} = await reviewState();
    const review = rows.find(row => row.id === person.id) || null;
    res.json({checklist: itemsFor(person, sets), review: review && {lastReviewedAt: review.lastReviewedAt, lastDecision: review.lastDecision, dueAt: review.dueAt, state: review.state, periodDays: period}});
  }));
  router.get('/operations/staff-center/lifecycle', ...route(async (req, res) => {
    const people = await staffList();
    const sets = await checklist(people.map(person => person.id));
    const offboarded = (await database.query(
      `SELECT a.target AS id,a.actor_name AS "byName",a.created_at AS "at",a.detail FROM operations_audit a WHERE a.action='Staff offboarded' ORDER BY a.created_at DESC LIMIT 20`)).rows;
    res.json({
      people: people.map(person => ({id: person.id, name: person.name, email: person.email, role: person.role, team: person.team, suspended: person.suspended, ...itemsFor(person, sets)})),
      manualItems: MANUAL_CHECKS,
      offboarded: offboarded.map(row => ({...row, name: people.find(person => person.id === row.id)?.name || row.detail?.name || 'Former staff'})),
    });
  }));
  router.post('/operations/staff-center/lifecycle/:userId/check', ...route(async (req, res) => {
    const item = String(req.body?.item || '');
    if (!Object.prototype.hasOwnProperty.call(MANUAL_CHECKS, item)) throw fail('Choose a checklist item that is ticked by hand.');
    const done = req.body?.done === true;
    await transaction(async db => {
      const target = await staffTarget(db, req, req.params.userId);
      if (done) await db.query(`INSERT INTO operations_staff_checklist(user_id,item,done_by) VALUES($1,$2,$3) ON CONFLICT(user_id,item) DO NOTHING`, [target.id, item, me(req)]);
      else await db.query(`DELETE FROM operations_staff_checklist WHERE user_id=$1 AND item=$2`, [target.id, item]);
      await audit(db, req, done ? 'Onboarding item completed' : 'Onboarding item reopened', target.id, {item: MANUAL_CHECKS[item]});
    });
    res.json({item, done});
  }, true));
  router.post('/operations/staff-center/offboard/:userId', ...route(async (req, res) => {
    const reassignTo = req.body?.reassignTo ? String(req.body.reassignTo).slice(0, 64) : null;
    const reason = req.body?.reason ? text(req.body.reason, 300, 'reason') : null;
    if (req.body?.confirm !== true) throw fail('Confirm that you want to offboard this person.');
    const summary = await transaction(async db => {
      const target = await staffTarget(db, req, req.params.userId);
      if (target.id === me(req)) throw fail('You cannot offboard yourself.', 403);
      if (reassignTo) {
        if (reassignTo === target.id) throw fail('Choose someone else to take over the open tickets.');
        const heir = (await db.query(
          `SELECT 1 FROM users WHERE id::text=$1 AND account_deleted_at IS NULL AND COALESCE(operations_suspended,false)=false AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN')`, [reassignTo])).rows[0];
        if (!heir) throw fail('The person taking over the tickets must be an active staff member.');
      }
      await db.query(`UPDATE users SET operations_suspended=true,operations_permissions='[]'::jsonb WHERE id::text=$1`, [target.id]);
      const cards = await db.query(`UPDATE operations_records SET status='REVOKED' WHERE kind='staff_id_card' AND status='ACTIVE' AND payload->>'userId'=$1`, [target.id]);
      const sessions = await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL`, [target.id]);
      const tickets = await db.query(
        `UPDATE support_tickets SET assignee_id=$2,updated_at=NOW() WHERE assignee_id=$1 AND resolved_at IS NULL AND LOWER(COALESCE(status,'open')) <> ALL($3)`,
        [target.id, reassignTo, CLOSED]);
      await db.query(`INSERT INTO operations_staff_status(user_id,status) VALUES($1,'AWAY') ON CONFLICT(user_id) DO UPDATE SET status='AWAY',updated_at=NOW()`, [target.id]);
      const result = {name: target.name, cardsRevoked: cards.rowCount, sessionsRevoked: sessions.rowCount, ticketsReassigned: tickets.rowCount, reassignedTo: reassignTo, reason};
      await audit(db, req, 'Staff offboarded', target.id, result);
      return result;
    });
    res.json(summary);
  }, true));

  // ================================================================ announcements (#11)
  router.get('/operations/my-announcements', ...route(async (req, res) => {
    const rows = (await database.query(
      `SELECT a.id,a.title,a.body,a.tone,a.author_name AS "authorName",a.created_at AS "createdAt",a.expires_at AS "expiresAt",r.read_at AS "readAt"
       FROM operations_announcements a LEFT JOIN operations_announcement_reads r ON r.announcement_id=a.id AND r.user_id=$1
       WHERE a.archived_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>NOW()) ORDER BY a.created_at DESC LIMIT 50`, [me(req)])).rows;
    res.json({announcements: rows, unread: rows.filter(row => !row.readAt).length});
  }));
  router.post('/operations/my-announcements/:id/read', ...route(async (req, res) => {
    const found = (await database.query(`SELECT 1 FROM operations_announcements WHERE id=$1`, [req.params.id])).rows[0];
    if (!found) throw fail('Announcement not found.', 404);
    await database.query(`INSERT INTO operations_announcement_reads(announcement_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [req.params.id, me(req)]);
    res.json({read: true});
  }));
  router.get('/operations/staff-center/announcements', ...route(async (req, res) => {
    const staffCount = (await database.query(
      `SELECT count(*)::int AS n FROM users WHERE account_deleted_at IS NULL AND COALESCE(operations_suspended,false)=false AND UPPER(COALESCE(role,'USER')) IN ('STAFF','ADMIN','SUPER_ADMIN','DATABASE_ADMIN')`)).rows[0].n;
    const rows = (await database.query(
      `SELECT a.id,a.title,a.body,a.tone,a.author_name AS "authorName",a.created_at AS "createdAt",a.expires_at AS "expiresAt",a.archived_at AS "archivedAt",
         COALESCE(json_agg(json_build_object('name',COALESCE(u.full_name,u.name,u.email),'readAt',r.read_at) ORDER BY r.read_at) FILTER (WHERE r.user_id IS NOT NULL),'[]') AS readers
       FROM operations_announcements a LEFT JOIN operations_announcement_reads r ON r.announcement_id=a.id LEFT JOIN users u ON u.id::text=r.user_id
       GROUP BY a.id ORDER BY a.archived_at IS NULL DESC,a.created_at DESC LIMIT 100`)).rows;
    res.json({announcements: rows.map(row => ({...row, reads: row.readers.length})), audience: staffCount});
  }));
  router.post('/operations/staff-center/announcements', ...route(async (req, res) => {
    const body = req.body || {};
    const title = text(body.title, 120, 'title');
    const message = text(body.body, 2000, 'message');
    const tone = ANNOUNCEMENT_TONES.includes(body.tone) ? body.tone : 'info';
    const days = [1, 3, 7, 14, 30].includes(Number(body.expiresInDays)) ? Number(body.expiresInDays) : null;
    const row = await transaction(async db => {
      const id = crypto.randomUUID();
      const created = (await db.query(
        `INSERT INTO operations_announcements(id,title,body,tone,author_id,author_name,expires_at) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7::int IS NULL THEN NULL ELSE NOW()+make_interval(days => $7::int) END)
         RETURNING id,title,body,tone,author_name AS "authorName",created_at AS "createdAt",expires_at AS "expiresAt",archived_at AS "archivedAt"`,
        [id, title, message, tone, me(req), myName(req), days])).rows[0];
      await db.query(`INSERT INTO operations_announcement_reads(announcement_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [id, me(req)]);
      await audit(db, req, 'Staff announcement posted', id, {title, tone, expiresInDays: days});
      return created;
    });
    res.status(201).json({announcement: row});
  }, true));
  router.post('/operations/staff-center/announcements/:id/archive', ...route(async (req, res) => {
    await transaction(async db => {
      const row = (await db.query(`UPDATE operations_announcements SET archived_at=NOW() WHERE id=$1 AND archived_at IS NULL RETURNING title`, [req.params.id])).rows[0];
      if (!row) throw fail('Announcement not found or already archived.', 404);
      await audit(db, req, 'Staff announcement archived', req.params.id, {title: row.title});
    });
    res.json({archived: true});
  }, true));

  // ================================================================ activity alerts (#12)
  const computeAlerts = async () => {
    const settings = await staffSettings.load();
    const people = await staffList();
    const byId = new Map(people.map(person => [person.id, person]));
    const ids = people.map(person => person.id);
    const alerts = [];
    // Many customer lookups by one person within an hour.
    const bursts = (await database.query(
      `SELECT staff_id AS id,date_trunc('hour',created_at) AS hour,count(*)::int AS n FROM operations_lookup_grants
       WHERE created_at > NOW() - INTERVAL '7 days' GROUP BY 1,2 HAVING count(*) >= $1 ORDER BY 2 DESC`, [settings.lookupAlertPerHour])).rows;
    for (const row of bursts) {
      alerts.push({key: `lookups:${row.id}:${new Date(row.hour).toISOString()}`, kind: 'lookups', severity: 'serious', staffId: row.id, staffName: byId.get(row.id)?.name || 'Unknown',
        title: `${row.n} customer lookups in one hour`, detail: `Threshold is ${settings.lookupAlertPerHour} an hour.`, at: row.hour});
    }
    // A sign-in from a browser and address the person has not used before (and they had signed in before).
    const devices = (await database.query(
      `SELECT s.id,s."userId"::text AS uid,s.user_agent AS ua,s.ip_address AS ip,s.created_at AS at FROM auth_sessions s
       WHERE s."userId"::text = ANY($1) AND s.created_at > NOW() - INTERVAL '7 days'
         AND EXISTS (SELECT 1 FROM auth_sessions o WHERE o."userId"=s."userId" AND o.created_at < s.created_at)
         AND NOT EXISTS (SELECT 1 FROM auth_sessions o WHERE o."userId"=s."userId" AND o.created_at < s.created_at
           AND COALESCE(o.user_agent,'')=COALESCE(s.user_agent,'') AND COALESCE(o.ip_address::text,'')=COALESCE(s.ip_address::text,''))
       ORDER BY s.created_at DESC LIMIT 50`, [ids]).catch(() => ({rows: []}))).rows;
    for (const row of devices) {
      alerts.push({key: `device:${row.id}`, kind: 'device', severity: 'warning', staffId: row.uid, staffName: byId.get(row.uid)?.name || 'Unknown',
        title: 'Sign-in from a new device', detail: `${String(row.ua || 'Unknown browser').slice(0, 80)}${row.ip ? ` · ${row.ip}` : ''}`, at: row.at});
    }
    // Operations activity outside working hours, grouped per person per day.
    const activity = (await database.query(
      `SELECT actor_id AS id,created_at AS at FROM operations_audit WHERE actor_id = ANY($1) AND created_at > NOW() - INTERVAL '7 days' ORDER BY created_at DESC LIMIT 5000`, [ids])).rows;
    const offHours = new Map();
    for (const row of activity) {
      const hour = localHour(new Date(row.at), settings.workTimezone || 'UTC');
      if (hour >= settings.workHoursStart && hour < settings.workHoursEnd) continue;
      const day = new Date(row.at).toISOString().slice(0, 10);
      const key = `hours:${row.id}:${day}`;
      const entry = offHours.get(key) || {id: row.id, day, n: 0, at: row.at};
      entry.n += 1;
      offHours.set(key, entry);
    }
    for (const [key, entry] of offHours) {
      alerts.push({key, kind: 'hours', severity: 'info', staffId: entry.id, staffName: byId.get(entry.id)?.name || 'Unknown',
        title: `${entry.n} action${entry.n === 1 ? '' : 's'} outside working hours`, detail: `Working hours are ${settings.workHoursStart}:00–${settings.workHoursEnd}:00 (${settings.workTimezone || 'UTC'}).`, at: entry.at});
    }
    const acks = new Map((await database.query(`SELECT key,acked_at FROM operations_staff_alert_acks WHERE key = ANY($1)`, [alerts.map(alert => alert.key)])).rows.map(row => [row.key, row.acked_at]));
    return alerts.map(alert => ({...alert, acknowledgedAt: acks.get(alert.key) || null})).sort((a, b) => new Date(b.at) - new Date(a.at));
  };
  router.get('/operations/staff-center/alerts', ...route(async (req, res) => {
    if (!isAdminReq(req)) throw fail('Activity alerts are for administrators.', 403);
    const alerts = await computeAlerts();
    const settings = await staffSettings.load();
    res.json({alerts, open: alerts.filter(alert => !alert.acknowledgedAt).length,
      thresholds: {lookupAlertPerHour: settings.lookupAlertPerHour, workHoursStart: settings.workHoursStart, workHoursEnd: settings.workHoursEnd, workTimezone: settings.workTimezone}});
  }));
  router.post('/operations/staff-center/alerts/ack', ...route(async (req, res) => {
    const keys = (Array.isArray(req.body?.keys) ? req.body.keys : [req.body?.key]).filter(key => typeof key === 'string' && /^(lookups|device|hours):/.test(key)).slice(0, 100);
    if (!keys.length) throw fail('Choose an alert.');
    await transaction(async db => {
      for (const key of keys) await db.query(`INSERT INTO operations_staff_alert_acks(key,acked_by) VALUES($1,$2) ON CONFLICT DO NOTHING`, [key.slice(0, 200), me(req)]);
      await audit(db, req, 'Staff activity alerts acknowledged', 'staff-alerts', {keys});
    });
    res.json({acknowledged: keys.length});
  }, true));

  // ================================================================ badges for the section cards
  router.get('/operations/staff-badges', ...route(async (req, res) => {
    const admin = isAdminReq(req);
    const [unread, requests, reviews, alerts, goals] = await Promise.all([
      database.query(
        `SELECT count(*)::int AS n FROM operations_announcements a WHERE a.archived_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>NOW())
           AND NOT EXISTS (SELECT 1 FROM operations_announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=$1)`, [me(req)]),
      database.query(`SELECT count(*)::int AS n FROM operations_customer_requests WHERE status='PENDING' ${admin ? 'AND requested_by<>$1' : 'AND requested_by=$1'}`, [me(req)]),
      admin ? reviewState().then(state => state.rows.filter(row => row.state !== 'ok').length) : Promise.resolve(0),
      admin ? computeAlerts().then(list => list.filter(alert => !alert.acknowledgedAt).length).catch(() => 0) : Promise.resolve(0),
      database.query(`SELECT count(*)::int AS n FROM operations_staff_feedback WHERE staff_id=$1 AND deleted_at IS NULL AND acknowledged_at IS NULL`, [me(req)]),
    ]);
    res.json({announcements: unread.rows[0].n, customers: requests.rows[0].n, reviews, alerts, coaching: goals.rows[0].n});
  }));
}

module.exports = {registerStaffExtras, REQUEST_KINDS, MANUAL_CHECKS, localHour};
