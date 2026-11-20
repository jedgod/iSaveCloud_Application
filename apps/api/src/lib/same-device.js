'use strict';
/**
 * "A device cannot remotely lock itself or activate lost mode against itself."
 *
 * Calling-device identity comes from the SERVER: auth_sessions.device_id, written when a session enrolls a device
 * (POST /devices/register-mobile) or binds to one it owns (POST /devices/:id/bind-session). A client-declared
 * `currentDeviceId` / `x-current-device-id` is still honoured, but only ever as an EXTRA restriction (union): it can add
 * a device to the blocked set, never remove one and never authorise anything on its own.
 *
 * Remaining limitation: a session that never binds has no server-known device. Binding strength therefore depends on
 * enrollment; proof-of-possession of a device-held key (platform secure storage) is the next step (docs/v8.3-device-identity-design.md).
 */
const BLOCKED_SAME_DEVICE_COMMANDS = new Set([
  'LOCK_DEVICE',
  'REMOTE_LOCK',
  'LOST_MODE',
  'LOST_MODE_ACTIVATE',
  'PLAY_ALARM',
  'REMOTE_LOCATE',
  'LOCATE_DEVICE',
  'REMOTE_WIPE',
]);

/** Client-DECLARED device id (restriction-only input). */
function getCurrentDeviceId(req) {
  const fromBody = String(req?.body?.currentDeviceId || '').trim();
  if (fromBody) return fromBody;
  const header = typeof req?.header === 'function' ? req.header('x-current-device-id') : req?.headers?.['x-current-device-id'];
  return String(header || '').trim();
}

/** Device id the SERVER bound to this session ('' when the session is unbound or the column does not exist yet). */
async function getBoundDeviceId(req, db) {
  const sessionId = req?.auth?.sessionId;
  const userId = req?.auth?.userId;
  if (!sessionId || !userId) return '';
  const pool = db || require('../db').pool;
  try {
    const result = await pool.query(
      `SELECT device_id FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL`,
      [String(sessionId), String(userId)],
    );
    return String(result.rows[0]?.device_id || '');
  } catch (error) {
    if (error.code === '42703') return ''; // migration 20261121 not applied yet: behave as unbound
    throw error;
  }
}

/** Server-recorded device binding of the session: {deviceId, strength: 'none' | 'weak' | 'key'}. */
async function getSessionBinding(req, db) {
  const sessionId = req?.auth?.sessionId;
  const userId = req?.auth?.userId;
  if (!sessionId || !userId) return {deviceId: '', strength: 'none'};
  const pool = db || require('../db').pool;
  try {
    const result = await pool.query(
      `SELECT device_id, binding_strength FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL`,
      [String(sessionId), String(userId)],
    );
    return {deviceId: String(result.rows[0]?.device_id || ''), strength: String(result.rows[0]?.binding_strength || (result.rows[0]?.device_id ? 'weak' : 'none'))};
  } catch (error) {
    if (error.code === '42703') {
      // binding_strength column not there yet: fall back to the device id alone (treated as weak)
      const bound = await getBoundDeviceId(req, db);
      return {deviceId: bound, strength: bound ? 'weak' : 'none'};
    }
    throw error;
  }
}

/** Every device the caller may be: server-bound first, plus any client-declared one. Used for blocking only. */
async function getCallingDeviceIds(req, db) {
  const ids = new Set();
  const bound = await getBoundDeviceId(req, db);
  if (bound) ids.add(bound);
  const declared = getCurrentDeviceId(req);
  if (declared) ids.add(declared);
  return [...ids];
}

/** currentDeviceId may be a single id or an array of ids. */
function isBlockedSameDeviceCommand({commandType, currentDeviceId, targetDeviceId}) {
  const callers = [].concat(currentDeviceId || []).map(String).filter(Boolean);
  return callers.includes(String(targetDeviceId)) && BLOCKED_SAME_DEVICE_COMMANDS.has(commandType);
}

module.exports = {BLOCKED_SAME_DEVICE_COMMANDS, getBoundDeviceId, getCallingDeviceIds, getSessionBinding, getCurrentDeviceId, isBlockedSameDeviceCommand};
