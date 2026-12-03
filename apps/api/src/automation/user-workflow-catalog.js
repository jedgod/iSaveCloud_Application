'use strict';

/**
 * What a customer can put in a personal workflow. The server owns this list: the browser fetches it, and every
 * saved definition is checked against it again here, so a hand-made request cannot add steps that are not listed.
 * Customers can only build with their own devices, backups, account security and family alerts; nothing here is administrative.
 */
const SECURITY = 'Security & Account';
const DEVICE = 'Device Protection';
const CLOUD = 'Cloud Storage & Backup';
const FAMILY = 'Family & Alerts';
/** deviceScoped triggers can be limited to some of the person's registered devices. */
const TRIGGERS = {
  UNUSUAL_LOGIN: {label: 'Unusual login detected', hint: 'A sign-in to your account looks unusual.', group: SECURITY, icon: 'login'},
  PASSWORD_CHANGED: {label: 'Password changed', hint: 'The password on your account is changed.', group: SECURITY, icon: 'login'},
  NEW_DEVICE_REGISTERED: {label: 'New device registered', hint: 'A new device is added to your account.', group: SECURITY, icon: 'device'},
  SIM_CHANGED: {label: 'SIM change detected', hint: 'The SIM in one of your devices changes.', group: SECURITY, icon: 'sim', deviceScoped: true},
  DEVICE_REPORTED_STOLEN: {label: 'Device reported stolen', hint: 'You report one of your devices stolen.', group: DEVICE, icon: 'theft', deviceScoped: true},
  DEVICE_LOCATION_EVENT: {label: 'Device location event received', hint: 'One of your devices reports a new location.', group: DEVICE, icon: 'location', deviceScoped: true},
  BATTERY_LOW: {label: 'Battery level below threshold', hint: 'A device battery falls below a level you choose.', group: DEVICE, icon: 'device', deviceScoped: true, params: {thresholdPercent: {min: 1, max: 50, default: 15, label: 'Battery below (%)'}}},
  PROTECTION_STATUS_CHANGED: {label: 'Device protection status changed', hint: 'Protection is turned on or off, or changes state.', group: DEVICE, icon: 'theft', deviceScoped: true},
  DEVICE_NOT_REGISTERED: {label: 'Device not registered', hint: 'A device you use is not registered yet.', group: DEVICE, icon: 'device'},
  BACKUP_COMPLETED: {label: 'Backup completed', hint: 'A cloud backup finishes successfully.', group: CLOUD, icon: 'backup', deviceScoped: true},
  BACKUP_FAILED: {label: 'Backup failed', hint: 'A cloud backup does not finish.', group: CLOUD, icon: 'backup', deviceScoped: true},
  STORAGE_NEAR_FULL: {label: 'Storage threshold reached', hint: 'Your cloud storage passes a set level.', group: CLOUD, icon: 'backup', params: {thresholdPercent: {min: 50, max: 99, default: 90, label: 'Warn at (%)'}}},
  TRUSTED_CONTACT_ADDED: {label: 'Trusted contact added', hint: 'Someone is added as a trusted contact.', group: FAMILY, icon: 'family'},
  EMERGENCY_ALERT_RECEIVED: {label: 'Emergency alert received', hint: 'A family member sends you an emergency alert.', group: FAMILY, icon: 'family'},
  FAMILY_LOCATION_SHARED: {label: 'Family location shared', hint: 'A family member starts sharing location with you.', group: FAMILY, icon: 'family'},
  SUBSCRIPTION_EXPIRING: {label: 'Subscription expiring', hint: 'Your plan is about to end.', group: FAMILY, icon: 'plan', params: {daysBefore: {min: 1, max: 30, default: 7, label: 'Days before'}}},
  SCHEDULE: {label: 'Scheduled event', hint: 'Every day or week at a set time.', group: FAMILY, icon: 'schedule'},
};
const CATEGORIES = [SECURITY, DEVICE, CLOUD, FAMILY];

/** Checks that decide whether the actions may run. OWNERSHIP_VERIFIED can never be left out of a protection workflow. */
const CONDITIONS = {
  OWNERSHIP_VERIFIED: {label: 'Device ownership is verified', hint: 'Only continue for a device you own.'},
  PROTECTION_ELIGIBLE: {label: 'Device is eligible for protection', hint: 'The device supports the requested protection.'},
  HIGH_RISK: {label: 'Risk level is high', hint: 'Only continue when the event looks risky.'},
  OUTSIDE_QUIET_HOURS: {label: 'Not during quiet hours', hint: 'Hold non-urgent steps until the morning.'},
};

const ACTIONS = {
  OPEN_RECOVERY_CASE: {label: 'Open a recovery case', hint: 'Start a case you can follow in Lost / Stolen.', permissions: ['device.read', 'evidence.write'], sensitive: false},
  NOTIFY_OWNER: {label: 'Notify me', hint: 'Send you an email or push notification.', permissions: ['notify.self'], sensitive: false},
  NOTIFY_TRUSTED_CONTACTS: {label: 'Notify trusted contacts', hint: 'Message the family and contacts you chose.', permissions: ['contacts.notify'], sensitive: true},
  REQUEST_DEVICE_PROTECTION: {label: 'Request device protection', hint: 'Ask for the protection the device supports, such as lock or Lost Mode.', permissions: ['device.read', 'device.protect', 'location.read'], sensitive: true, needs: ['OWNERSHIP_VERIFIED']},
  REQUEST_DEVICE_LOCK: {label: 'Lock device', hint: 'Ask iSaveCloud to lock the device. It always asks for your approval with multi-factor verification before it runs.', permissions: ['device.read', 'device.protect'], sensitive: true, needs: ['OWNERSHIP_VERIFIED'], needsDeviceTrigger: true},
  PRESERVE_EVIDENCE: {label: 'Preserve incident evidence', hint: 'Keep a record of what happened.', permissions: ['evidence.write'], sensitive: false},
  START_BACKUP: {label: 'Start a cloud backup', hint: 'Back up the device now.', permissions: ['device.read', 'backup.run'], sensitive: false},
  REQUIRE_STEP_UP_AUTH: {label: 'Ask for extra verification', hint: 'Ask for another sign-in check next time.', permissions: ['auth.stepup'], sensitive: true},
  SEND_REMINDER: {label: 'Send a reminder', hint: 'Remind you to take a step.', permissions: ['notify.self'], sensitive: false},
};

const PERMISSIONS = {
  'device.read': 'See the status of your devices',
  'device.protect': 'Request protection actions your device supports',
  'location.read': 'Use your device location',
  'contacts.notify': 'Message your trusted contacts',
  'notify.self': 'Send you notifications',
  'backup.run': 'Start cloud backups',
  'auth.stepup': 'Ask for extra sign-in verification',
  'evidence.write': 'Keep incident evidence in your account',
};

const TEMPLATES = [
  {id: 'protect-stolen-device', name: 'Automatically protect a stolen device', description: 'Open a recovery case, tell you and your contacts, request supported protection and keep the evidence.',
    definition: {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}, {type: 'PROTECTION_ELIGIBLE'}], actions: [{type: 'NOTIFY_OWNER'}, {type: 'REQUEST_DEVICE_LOCK'}, {type: 'OPEN_RECOVERY_CASE'}, {type: 'NOTIFY_TRUSTED_CONTACTS'}, {type: 'PRESERVE_EVIDENCE'}]}},
  {id: 'auto-backup', name: 'Automatic cloud backup', description: 'Back up your device every day.',
    definition: {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'daily', time: '02:00'}, conditions: [], actions: [{type: 'START_BACKUP'}, {type: 'NOTIFY_OWNER'}]}},
  {id: 'sim-change-alert', name: 'SIM change security alert', description: 'Verify the device is yours, alert you and ask for extra verification.',
    definition: {trigger: {type: 'SIM_CHANGED'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'NOTIFY_OWNER'}, {type: 'REQUIRE_STEP_UP_AUTH'}, {type: 'PRESERVE_EVIDENCE'}]}},
  {id: 'unusual-login', name: 'Unusual login protection', description: 'When a sign-in looks risky, alert you and ask for extra verification.',
    definition: {trigger: {type: 'UNUSUAL_LOGIN'}, conditions: [{type: 'HIGH_RISK'}], actions: [{type: 'NOTIFY_OWNER'}, {type: 'REQUIRE_STEP_UP_AUTH'}]}},
  {id: 'storage-warning', name: 'Storage capacity warning', description: 'Warn you before your cloud storage fills up.',
    definition: {trigger: {type: 'STORAGE_NEAR_FULL', params: {thresholdPercent: 90}}, conditions: [{type: 'OUTSIDE_QUIET_HOURS'}], actions: [{type: 'SEND_REMINDER'}]}},
  {id: 'device-registration', name: 'Device registration reminder', description: 'Remind you to register a device that is not protected yet.',
    definition: {trigger: {type: 'DEVICE_NOT_REGISTERED'}, conditions: [{type: 'OUTSIDE_QUIET_HOURS'}], actions: [{type: 'SEND_REMINDER'}]}},
  {id: 'family-location', name: 'Family location-sharing notification', description: 'Tell you when a family member shares their location.',
    definition: {trigger: {type: 'FAMILY_LOCATION_SHARED'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]}},
  {id: 'subscription-expiry', name: 'Subscription expiration reminder', description: 'Remind you before your plan ends.',
    definition: {trigger: {type: 'SUBSCRIPTION_EXPIRING', params: {daysBefore: 7}}, conditions: [], actions: [{type: 'SEND_REMINDER'}]}},
];

const {REGISTERED} = require('./user-automation-handlers');
const MAX_STEPS = 12;
const MAX_DEVICES = 20;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Check a definition and return a cleaned copy (only known fields) plus the permissions it needs.
 * Errors are plain sentences for the person building the workflow.
 */
function validateDefinition(input) {
  const errors = [];
  const def = input && typeof input === 'object' ? input : {};
  const trigger = def.trigger && TRIGGERS[def.trigger.type] ? {type: def.trigger.type} : null;
  if (!trigger) errors.push('Choose a trigger.');
  else {
    const spec = TRIGGERS[trigger.type].params;
    if (spec) {
      trigger.params = {};
      for (const [key, rule] of Object.entries(spec)) {
        const value = Number(def.trigger.params?.[key] ?? rule.default);
        if (!Number.isInteger(value) || value < rule.min || value > rule.max) errors.push(`${rule.label} must be a whole number from ${rule.min} to ${rule.max}.`);
        else trigger.params[key] = value;
      }
    }
  }
  if (trigger) {
    const raw = def.trigger.settings && typeof def.trigger.settings === 'object' ? def.trigger.settings : {};
    const settings = {};
    const spec = TRIGGERS[trigger.type];
    if (Array.isArray(raw.devices)) {
      const ids = [...new Set(raw.devices.map(String))];
      if (!spec.deviceScoped) errors.push('This trigger cannot be limited to specific devices.');
      else if (!ids.length || ids.length > MAX_DEVICES) errors.push(`Choose between 1 and ${MAX_DEVICES} devices, or all devices.`);
      else settings.devices = ids;
    }
    if (trigger.type !== 'SCHEDULE' && raw.frequency && raw.frequency.mode === 'once_per') {
      const hours = Number(raw.frequency.hours);
      if (!Number.isInteger(hours) || hours < 1 || hours > 168) errors.push('"At most once every" must be 1 to 168 hours.');
      else settings.frequency = {mode: 'once_per', hours};
    }
    if (trigger.type !== 'SCHEDULE' && raw.window) {
      if (!TIME.test(String(raw.window.from || '')) || !TIME.test(String(raw.window.to || '')) || raw.window.from === raw.window.to) errors.push('Enter a time window as two different HH:MM times.');
      else settings.window = {from: raw.window.from, to: raw.window.to};
    }
    if (Object.keys(settings).length) trigger.settings = settings;
  }
  const pick = (list, catalog, noun) => {
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || !catalog[item.type]) { errors.push(`Unknown ${noun}.`); continue; }
      if (!out.some(existing => existing.type === item.type)) out.push({type: item.type});
    }
    return out;
  };
  const conditions = pick(def.conditions, CONDITIONS, 'condition');
  const actions = pick(def.actions, ACTIONS, 'action');
  if (!actions.length) errors.push('Add at least one action.');
  if (1 + conditions.length + actions.length > MAX_STEPS) errors.push(`A workflow can have at most ${MAX_STEPS} steps.`);
  for (const action of actions) {
    if (ACTIONS[action.type].needsDeviceTrigger && trigger && !TRIGGERS[trigger.type].deviceScoped) errors.push(`"${ACTIONS[action.type].label}" needs a trigger that is tied to a device, such as "Device reported stolen".`);
    for (const needed of ACTIONS[action.type].needs || []) {
      if (!conditions.some(condition => condition.type === needed)) errors.push(`"${ACTIONS[action.type].label}" requires the condition "${CONDITIONS[needed].label}". Ownership is always verified.`);
    }
  }
  let schedule;
  if (trigger?.type === 'SCHEDULE') {
    const mode = def.schedule?.mode;
    const time = String(def.schedule?.time || '');
    if (!['daily', 'weekly'].includes(mode)) errors.push('Choose daily or weekly for the schedule.');
    else if (!TIME.test(time)) errors.push('Enter the schedule time as HH:MM.');
    else {
      schedule = {mode, time};
      if (mode === 'weekly') {
        const weekday = Number(def.schedule?.weekday);
        if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) errors.push('Choose a day of the week.');
        else schedule.weekday = weekday;
      }
    }
  }
  const notifications = {email: def.notifications?.email !== false, push: def.notifications?.push !== false};
  const permissions = [...new Set(actions.flatMap(action => ACTIONS[action.type].permissions))].sort();
  return {ok: errors.length === 0, errors, clean: {trigger, conditions, actions, ...(schedule ? {schedule} : {}), notifications}, permissions};
}

/** A plain-language, side-effect-free description of what the workflow would do. Used by "Test workflow". */
function describePlan(clean) {
  const settings = clean.trigger.settings || {};
  const notes = [settings.devices ? `${settings.devices.length} selected device(s)` : null, settings.frequency ? `at most once every ${settings.frequency.hours} h` : null, settings.window ? `between ${settings.window.from} and ${settings.window.to}` : null].filter(Boolean);
  const steps = [`When: ${TRIGGERS[clean.trigger.type].label}${notes.length ? ` (${notes.join(', ')})` : ''}`];
  for (const condition of clean.conditions) steps.push(`Check: ${CONDITIONS[condition.type].label}`);
  for (const action of clean.actions) steps.push(`Then: ${ACTIONS[action.type].label}`);
  return steps;
}

function catalog() {
  const list = source => Object.entries(source).map(([id, value]) => ({id, ...value}));
  return {
    categories: CATEGORIES, triggers: list(TRIGGERS), conditions: list(CONDITIONS), actions: list(ACTIONS).map(action => ({...action, executable: REGISTERED.includes(action.id)})), templates: TEMPLATES,
    permissions: Object.entries(PERMISSIONS).map(([id, label]) => ({id, label})), maxSteps: MAX_STEPS,
  };
}

module.exports = {TRIGGERS, CONDITIONS, ACTIONS, PERMISSIONS, TEMPLATES, validateDefinition, describePlan, catalog};
