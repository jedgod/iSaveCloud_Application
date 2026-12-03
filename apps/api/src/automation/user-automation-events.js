'use strict';

const {TRIGGERS} = require('./user-workflow-catalog');

/**
 * Trigger registry: every event type the engine accepts, with a strict payload schema.
 * Anything not listed here is refused at ingestion, and so is any payload field that is not declared.
 * `source` says who may publish it: 'service' events come from iSaveCloud services (device, backup, security) through
 * the service-authenticated endpoint or in-process publishers; 'engine' events are produced by the engine itself.
 */
const str = (max = 80) => ({kind: 'string', max});
const num = (min, max) => ({kind: 'number', min, max});
const bool = () => ({kind: 'boolean'});
const oneOf = list => ({kind: 'enum', list});
const device = {deviceId: {...str(80), required: true}};

const REGISTRY = {
  DEVICE_REPORTED_STOLEN: {source: 'service', payload: {...device}},
  SIM_CHANGED: {source: 'service', payload: {...device}},
  UNUSUAL_LOGIN: {source: 'service', payload: {risk: oneOf(['LOW', 'MEDIUM', 'HIGH'])}},
  PASSWORD_CHANGED: {source: 'service', payload: {}},
  NEW_DEVICE_REGISTERED: {source: 'service', payload: {...device}},
  DEVICE_LOCATION_EVENT: {source: 'service', payload: {...device}},
  BATTERY_LOW: {source: 'service', payload: {...device, level: {...num(0, 100), required: true}}},
  PROTECTION_STATUS_CHANGED: {source: 'service', payload: {...device, protectionEnabled: bool()}},
  DEVICE_NOT_REGISTERED: {source: 'service', payload: {}},
  BACKUP_COMPLETED: {source: 'service', payload: {deviceId: str(80), jobId: str(80)}},
  BACKUP_FAILED: {source: 'service', payload: {deviceId: str(80), jobId: str(80)}},
  STORAGE_NEAR_FULL: {source: 'service', payload: {percent: {...num(0, 100), required: true}}},
  TRUSTED_CONTACT_ADDED: {source: 'service', payload: {}},
  EMERGENCY_ALERT_RECEIVED: {source: 'service', payload: {}},
  FAMILY_LOCATION_SHARED: {source: 'service', payload: {}},
  SUBSCRIPTION_EXPIRING: {source: 'service', payload: {daysLeft: {...num(0, 365), required: true}}},
  SCHEDULE: {source: 'engine', payload: {workflowId: {...str(80), required: true}, slot: {...str(40), required: true}}},
};

// The registry and the builder catalog must describe the same triggers.
for (const id of Object.keys(TRIGGERS)) if (!REGISTRY[id]) throw new Error(`Trigger ${id} has no event schema`);

function checkField(name, rule, value) {
  if (rule.kind === 'string') return typeof value === 'string' && value.length > 0 && value.length <= rule.max ? null : `${name} must be text of up to ${rule.max} characters`;
  if (rule.kind === 'number') return typeof value === 'number' && Number.isFinite(value) && value >= rule.min && value <= rule.max ? null : `${name} must be a number from ${rule.min} to ${rule.max}`;
  if (rule.kind === 'boolean') return typeof value === 'boolean' ? null : `${name} must be true or false`;
  if (rule.kind === 'enum') return rule.list.includes(value) ? null : `${name} must be one of ${rule.list.join(', ')}`;
  return `${name} is not valid`;
}

/** Validate an event. Returns {ok:true, payload} with only declared fields, or {ok:false, error}. */
function validateEvent(type, payload, {allowEngine = false} = {}) {
  const entry = REGISTRY[type];
  if (!entry) return {ok: false, error: `Unknown event type "${type}".`};
  if (entry.source === 'engine' && !allowEngine) return {ok: false, error: `"${type}" is produced by the engine and cannot be published.`};
  if (payload === undefined || payload === null) payload = {};
  if (typeof payload !== 'object' || Array.isArray(payload)) return {ok: false, error: 'payload must be an object.'};
  for (const key of Object.keys(payload)) if (!entry.payload[key]) return {ok: false, error: `payload.${key} is not allowed for ${type}.`};
  const clean = {};
  for (const [name, rule] of Object.entries(entry.payload)) {
    if (payload[name] === undefined) { if (rule.required) return {ok: false, error: `payload.${name} is required for ${type}.`}; continue; }
    const problem = checkField(`payload.${name}`, rule, payload[name]);
    if (problem) return {ok: false, error: problem};
    clean[name] = payload[name];
  }
  return {ok: true, payload: clean};
}

module.exports = {REGISTRY, validateEvent};
