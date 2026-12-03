'use strict';

/**
 * Personal automation preferences. Every field has a type and a range, and unknown fields are refused,
 * so a hand-made request cannot store anything the page does not offer.
 * Safeguards that must never be switched off (authentication before sensitive actions, device ownership checks,
 * the append-only audit trail) are not settings at all.
 */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_FORMATS = ['locale', 'ymd', 'dmy', 'mdy'];
const TIME_FORMATS = ['locale', '12h', '24h'];
const MAX_DEVICES = 20;

const DEFAULTS = {
  general: {defaultBehavior: 'run', defaultDevices: 'all', timeZone: null, dateFormat: 'locale', timeFormat: 'locale'},
  notifications: {email: true, push: true, sms: false, executionSuccess: false, executionFailed: true, pendingApprovalReminders: true},
  security: {requireMfaForHighImpact: false, acceptContactRequests: true, notifyOnChanges: true},
  execution: {maxAttempts: 3, retryDelayMinutes: 5, maxRunsPerDay: 50, quietHoursEnabled: false, quietFrom: '22:00', quietTo: '07:00', defaultScheduleTime: '02:00', notifyAfterFailures: 1},
  privacy: {retentionDays: 365, shareDeviceInfoWithContacts: false},
};

const bool = value => typeof value === 'boolean';
const int = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const oneOf = list => value => list.includes(value);
const time = value => typeof value === 'string' && TIME.test(value);
const zones = (() => { try { return new Set(Intl.supportedValuesOf('timeZone').concat('UTC')); } catch { return new Set(['UTC']); } })();

const RULES = {
  general: {
    defaultBehavior: oneOf(['run', 'ask']),
    defaultDevices: value => value === 'all' || (Array.isArray(value) && value.length >= 1 && value.length <= MAX_DEVICES && value.every(id => typeof id === 'string' && id.length <= 80)),
    timeZone: value => value === null || (typeof value === 'string' && zones.has(value)),
    dateFormat: oneOf(DATE_FORMATS), timeFormat: oneOf(TIME_FORMATS),
  },
  notifications: {email: bool, push: bool, sms: bool, executionSuccess: bool, executionFailed: bool, pendingApprovalReminders: bool},
  security: {requireMfaForHighImpact: bool, acceptContactRequests: bool, notifyOnChanges: bool},
  execution: {
    maxAttempts: int(0, 5), retryDelayMinutes: int(1, 60), maxRunsPerDay: int(1, 500), quietHoursEnabled: bool, quietFrom: time, quietTo: time,
    defaultScheduleTime: time, notifyAfterFailures: int(1, 10),
  },
  privacy: {retentionDays: oneOf([90, 365, 730, 1095]), shareDeviceInfoWithContacts: bool},
};

const clone = value => JSON.parse(JSON.stringify(value));

/** Merge stored values over the defaults. Stored values that no longer validate fall back to the default. */
function resolve(stored) {
  const out = clone(DEFAULTS);
  for (const [section, fields] of Object.entries(RULES)) {
    for (const [key, ok] of Object.entries(fields)) {
      const value = stored?.[section]?.[key];
      if (value !== undefined && ok(value)) out[section][key] = value;
    }
  }
  return out;
}

/** Validate a partial update. Returns the cleaned patch or the first problem in plain words. */
function validatePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {error: 'Send the settings to change.'};
  const clean = {};
  for (const [section, values] of Object.entries(patch)) {
    if (!RULES[section]) return {error: `Unknown settings section "${section}".`};
    if (!values || typeof values !== 'object' || Array.isArray(values)) return {error: `Settings for "${section}" must be an object.`};
    clean[section] = {};
    for (const [key, value] of Object.entries(values)) {
      const ok = RULES[section][key];
      if (!ok) return {error: `Unknown setting "${section}.${key}".`};
      if (!ok(value)) return {error: `"${key}" has a value that is not allowed.`};
      clean[section][key] = value;
    }
  }
  if (!Object.keys(clean).length) return {error: 'Send the settings to change.'};
  return {clean};
}

/** Changes that weaken or reroute security are called out in the audit trail. */
const SENSITIVE = new Set(['security.requireMfaForHighImpact', 'security.acceptContactRequests', 'security.notifyOnChanges', 'privacy.shareDeviceInfoWithContacts', 'general.defaultDevices']);

module.exports = {DEFAULTS, RULES, resolve, validatePatch, SENSITIVE, DATE_FORMATS, TIME_FORMATS};
