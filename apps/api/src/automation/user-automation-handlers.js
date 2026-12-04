'use strict';

const crypto = require('crypto');

/**
 * Action registry for personal workflows. A step counts as completed only when its handler returns {confirmed: true}.
 * Each handler is idempotent for the key it is given, so a retry or a recovered lease never applies an effect twice.
 *
 * Registered in this release: NOTIFY_OWNER and SEND_REMINDER (an in-app notification in your account).
 * Device protection, backups, trusted-contact messages and step-up changes are NOT registered: they must go through the
 * existing device-management, backup and security services (ownership checks, MDM authorization, signed commands), and each
 * needs its own integration and tests first. A workflow step with no handler fails with ACTION_HANDLER_NOT_CONFIGURED; it is never
 * reported as done.
 */
const fail = (message, code, retryable = false) => Object.assign(new Error(message), {code, retryable});

async function inAppNotification({db, run, event, idempotencyKey, title, userId}) {
  const id = crypto.randomUUID();
  const body = event ? `Triggered by ${String(event.event_type || '').replace(/_/g, ' ').toLowerCase()}.` : 'Triggered by your workflow.';
  const inserted = await db.query(
    `INSERT INTO user_automation_notifications(id,user_id,title,body,channel,run_id,idempotency_key) VALUES($1,$2,$3,$4,'IN_APP',$5,$6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [id, userId, String(title).slice(0, 160), body.slice(0, 500), run.id, idempotencyKey]);
  const stored = (await db.query('SELECT id FROM user_automation_notifications WHERE idempotency_key=$1 AND user_id=$2', [idempotencyKey, userId])).rows[0];
  if (!stored) throw fail('The notification could not be stored.', 'NOTIFICATION_NOT_STORED', true);
  return {confirmed: true, channel: 'IN_APP', notificationId: stored.id, duplicate: inserted.rowCount === 0};
}

const handlers = {
  async NOTIFY_OWNER(context) { return inAppNotification({...context, title: `Alert: ${context.workflowName}`}); },
  async SEND_REMINDER(context) { return inAppNotification({...context, title: `Reminder: ${context.workflowName}`}); },
};

// REQUEST_DEVICE_LOCK intentionally has no worker handler until automation can submit a signed,
// single-use delegated authorization to Tenant MDM Command Center. Never fall back to R7.
// The action metadata (requiresGrant etc.) is still needed by the engine, so import only that.
const {ACTION_META} = require('./user-automation-device-lock');

const REGISTERED = Object.keys(handlers);

module.exports = {handlers, REGISTERED, fail, ACTION_META};
