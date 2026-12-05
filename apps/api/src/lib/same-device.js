'use strict';
/**
 * "A device cannot remotely lock itself or activate lost mode against itself."
 *
 * The calling device identifies itself with `currentDeviceId` (body) or the `x-current-device-id` header. Web/desktop
 * callers legitimately have no current device. This is a safety rule for the owner's own devices, not an
 * authentication boundary: ownership of the target is always verified separately against the database.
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

function getCurrentDeviceId(req) {
  const fromBody = String(req?.body?.currentDeviceId || '').trim();
  if (fromBody) return fromBody;
  const header = typeof req?.header === 'function' ? req.header('x-current-device-id') : req?.headers?.['x-current-device-id'];
  return String(header || '').trim();
}

function isBlockedSameDeviceCommand({commandType, currentDeviceId, targetDeviceId}) {
  return Boolean(currentDeviceId) && String(currentDeviceId) === String(targetDeviceId) && BLOCKED_SAME_DEVICE_COMMANDS.has(commandType);
}

/**
 * The same rule across duplicate registrations of ONE physical device (Lost Mode policy 3.1): a second iSaveCloud record that shares a
 * hardware identifier hash, installation, fingerprint or hardware-backed key with the target is the same handset and is blocked too.
 * Reads through `db` (pass the pool, not an open transaction: a missing optional table must not abort the caller's transaction).
 */
async function isBlockedSamePhysicalDevice(db, {commandType, currentDeviceId, targetDeviceId}) {
  if (isBlockedSameDeviceCommand({commandType, currentDeviceId, targetDeviceId})) return true;
  if (!currentDeviceId || !BLOCKED_SAME_DEVICE_COMMANDS.has(commandType)) return false;
  const {loadPhysicalIdentity, samePhysicalDevice} = require('../lost-mode/physical-identity.cjs');
  const [current, target] = await Promise.all([loadPhysicalIdentity(db, currentDeviceId), loadPhysicalIdentity(db, targetDeviceId)]);
  // Only the caller's OWN registrations count: a device id belonging to someone else proves nothing about this handset.
  if (!current || !target || current.ownerId !== target.ownerId) return false;
  return samePhysicalDevice(current, target).same;
}

module.exports = {BLOCKED_SAME_DEVICE_COMMANDS, getCurrentDeviceId, isBlockedSameDeviceCommand, isBlockedSamePhysicalDevice};
