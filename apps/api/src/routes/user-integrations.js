'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {TRIGGERS, ACTIONS} = require('../automation/user-workflow-catalog');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const REACHABLE_MINUTES = 15;
const label = (catalog, ids) => ids.filter(id => catalog[id]).map(id => catalog[id].label);
const deviceTriggers = () => Object.keys(TRIGGERS).filter(id => TRIGGERS[id].deviceScoped);

const fail = (status, message) => Object.assign(new Error(message), {status});
const role = req => String(req.user?.role || '').toUpperCase();
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');
const maskEmail = email => { const [name = '', host = ''] = String(email || '').split('@'); return name ? `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${host}` : ''; };

/** Cloud and external services need a provider connection that does not exist yet. They are listed, never faked. */
const UNAVAILABLE = [
  {id: 'cloud:google-drive', group: 'cloud', name: 'Google Drive', description: 'Back up and read files in your Google Drive.', scopes: ['Create files it makes in your Drive']},
  {id: 'cloud:dropbox', group: 'cloud', name: 'Dropbox', description: 'Back up to your Dropbox.', scopes: ['Write to an app folder']},
  {id: 'cloud:onedrive', group: 'cloud', name: 'OneDrive', description: 'Back up to your OneDrive.', scopes: ['Write to an app folder']},
  {id: 'external:webhooks', group: 'external', name: 'Webhooks', description: 'Send signed events to an HTTPS address you control.', scopes: ['Send events you choose']},
  {id: 'external:apis', group: 'external', name: 'Approved APIs', description: 'Connect services iSaveCloud has approved.', scopes: ['Scopes are shown per service']},
];

/**
 * Integrations: what your automations can use. Devices, notification channels and trusted contacts are read from your account.
 * Nothing here stores or exposes provider tokens or API secrets. A connection test only reads state; it never sends a message
 * or a device command.
 */
function createUserIntegrationsRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  let schema;
  const ensure = () => schema || (schema = (async () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^\s*BEGIN;/i, '').replace(/COMMIT;\s*$/i, '');
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(60421021)');
      await client.query(sql);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  })().catch(error => { schema = null; throw error; }));
  const wrap = fn => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) return res.status(error.status).json({error: error.message});
      console.error('[user-integrations]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };

  async function snapshot(userId) {
    const q = (sql, params = [userId]) => database.query(sql, params).then(result => result.rows);
    const [user] = await q(`SELECT email, COALESCE(email_verified,FALSE) AS email_verified, COALESCE(phone_verified,FALSE) AS phone_verified FROM users WHERE id::text=$1`);
    const devices = await q(`SELECT id,name,type,model,platform,status,"lastSeenAt","lastSyncAt","remoteLockEnabled","monitoringEnabled","wipeProtectionEnabled","factoryResetProtectionEnabled" FROM devices WHERE "userId"=$1 ORDER BY name LIMIT 100`);
    const [push] = await q(`SELECT COUNT(*)::int AS tokens, MAX(updated_at) AS "lastAt" FROM device_push_tokens WHERE user_id::text=$1`);
    const contacts = await q(`SELECT id,name,email,phone,"notifyOnRecovery" FROM trusted_contacts WHERE "userId"=$1 ORDER BY name LIMIT 100`);
    const [used] = await q(`SELECT COALESCE(jsonb_agg(definition), '[]'::jsonb) AS defs FROM user_automation_workflows WHERE user_id=$1 AND status='ACTIVE'`);
    return {user: user || {}, devices, push: push || {tokens: 0}, contacts, activeDefinitions: used?.defs || []};
  }
  const usedBy = (defs, action) => defs.filter(def => (def.actions || []).some(step => step.type === action)).length;
  const fresh = value => value && Date.now() - new Date(value).getTime() <= REACHABLE_MINUTES * 60_000;

  function build(data) {
    const {user, devices, push, contacts, activeDefinitions} = data;
    const items = [];
    for (const device of devices) {
      const reachable = fresh(device.lastSeenAt);
      items.push({
        id: `device:${device.id}`, group: 'devices', name: device.name, description: [device.model, device.platform || device.type].filter(Boolean).join(' · ') || 'Registered device',
        status: reachable ? 'connected' : 'attention', statusLabel: reachable ? 'Connected' : 'Not seen recently', account: 'Registered to your account', lastSyncAt: device.lastSyncAt || device.lastSeenAt || null,
        permissions: [
          {label: 'Monitor device status', granted: Boolean(device.monitoringEnabled)}, {label: 'Remote lock', granted: Boolean(device.remoteLockEnabled)},
          {label: 'Wipe protection', granted: Boolean(device.wipeProtectionEnabled)}, {label: 'Factory-reset protection', granted: Boolean(device.factoryResetProtectionEnabled)},
        ],
        triggers: label(TRIGGERS, deviceTriggers()), actions: label(ACTIONS, ['REQUEST_DEVICE_PROTECTION', 'START_BACKUP', 'OPEN_RECOVERY_CASE']),
        canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/devices', note: 'Reconnect from the iSaveCloud app on the device. To remove a device, use My Devices.',
      });
    }
    items.push({
      id: 'notify:email', group: 'notifications', name: 'Email', description: 'Alerts and reminders from your automations.', status: user.email_verified ? 'connected' : 'attention', statusLabel: user.email_verified ? 'Connected' : 'Email not verified',
      account: user.email ? maskEmail(user.email) : null, lastSyncAt: null, permissions: [{label: 'Send you automation alerts', granted: Boolean(user.email_verified)}], triggers: [], actions: label(ACTIONS, ['NOTIFY_OWNER', 'SEND_REMINDER']),
      usedBy: usedBy(activeDefinitions, 'NOTIFY_OWNER') + usedBy(activeDefinitions, 'SEND_REMINDER'), canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/settings', note: 'Verify your email in Settings.',
    });
    items.push({
      id: 'notify:sms', group: 'notifications', name: 'SMS', description: 'Text alerts to your verified phone.', status: user.phone_verified ? 'connected' : 'not_connected', statusLabel: user.phone_verified ? 'Connected' : 'No verified phone',
      account: user.phone_verified ? 'Verified phone on your account' : null, lastSyncAt: null, permissions: [{label: 'Send you text alerts', granted: Boolean(user.phone_verified)}], triggers: [], actions: label(ACTIONS, ['NOTIFY_OWNER']),
      canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/settings', note: 'Verify a phone number in Settings.',
    });
    items.push({
      id: 'notify:push', group: 'notifications', name: 'Push notifications', description: 'Alerts to your devices that have the app.', status: push.tokens > 0 ? 'connected' : 'not_connected', statusLabel: push.tokens > 0 ? 'Connected' : 'No device registered',
      account: push.tokens > 0 ? `${push.tokens} device${push.tokens === 1 ? '' : 's'} registered` : null, lastSyncAt: push.lastAt || null, permissions: [{label: 'Send you push alerts', granted: push.tokens > 0}], triggers: [], actions: label(ACTIONS, ['NOTIFY_OWNER']),
      canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/devices', note: 'Sign in to the iSaveCloud app on a device to register it for push.',
    });
    const reachable = contacts.filter(contact => contact.email || contact.phone);
    items.push({
      id: 'family:contacts', group: 'family', name: 'Trusted contacts', description: 'People your workflows may notify or ask to confirm.', status: contacts.length ? 'connected' : 'not_connected', statusLabel: contacts.length ? 'Connected' : 'No contacts yet',
      account: contacts.length ? `${contacts.length} contact${contacts.length === 1 ? '' : 's'}` : null, lastSyncAt: null,
      permissions: [{label: 'Be notified by your workflows', granted: contacts.length > 0}, {label: 'Confirm a recovery step (verified account needed)', granted: contacts.length > 0}], triggers: label(TRIGGERS, ['TRUSTED_CONTACT_ADDED', 'EMERGENCY_ALERT_RECEIVED']),
      actions: label(ACTIONS, ['NOTIFY_TRUSTED_CONTACTS']), usedBy: usedBy(activeDefinitions, 'NOTIFY_TRUSTED_CONTACTS'), canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/recovery', note: `${reachable.length} of ${contacts.length} can be reached. Manage contacts in Lost / Stolen.`,
    });
    const recovery = contacts.filter(contact => contact.notifyOnRecovery);
    items.push({
      id: 'family:recovery', group: 'family', name: 'Recovery contacts', description: 'Contacts told when a recovery case opens.', status: recovery.length ? 'connected' : 'not_connected', statusLabel: recovery.length ? 'Connected' : 'None chosen',
      account: recovery.length ? `${recovery.length} contact${recovery.length === 1 ? '' : 's'}` : null, lastSyncAt: null, permissions: [{label: 'Be told when a recovery case opens', granted: recovery.length > 0}], triggers: label(TRIGGERS, ['EMERGENCY_ALERT_RECEIVED']),
      actions: label(ACTIONS, ['OPEN_RECOVERY_CASE', 'NOTIFY_TRUSTED_CONTACTS']), canTest: true, canReconnect: false, canDisconnect: false, manageHref: '/recovery', note: 'Choose who is notified on recovery in Lost / Stolen.',
    });
    for (const entry of UNAVAILABLE) {
      items.push({
        id: entry.id, group: entry.group, name: entry.name, description: entry.description, status: 'unavailable', statusLabel: 'Not available yet', account: null, lastSyncAt: null,
        permissions: entry.scopes.map(scope => ({label: scope, granted: false})), triggers: [], actions: [], canTest: false, canReconnect: false, canDisconnect: false, manageHref: null,
        note: 'Connecting needs a provider authorization that is not set up yet. Nothing is stored for it, and no connection is simulated.',
      });
    }
    return items;
  }

  router.use('/automation-integrations', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automation-integrations', wrap(async (req, res) => {
    res.json({
      groups: [
        {key: 'cloud', label: 'Cloud storage'}, {key: 'devices', label: 'Devices'}, {key: 'notifications', label: 'Notifications'},
        {key: 'family', label: 'Family & recovery'}, {key: 'external', label: 'External services'},
      ],
      items: build(await snapshot(actor(req))),
    });
  }));

  // A test only reads state. It never sends a message, a device command or a request to a provider.
  router.post('/automation-integrations/test', wrap(async (req, res) => {
    const id = String(req.body?.id || '');
    const item = build(await snapshot(actor(req))).find(entry => entry.id === id);
    if (!item) throw fail(404, 'Integration not found.');
    if (!item.canTest) throw fail(409, 'This integration cannot be tested because it is not connected.');
    const device = id.startsWith('device:') ? (await snapshot(actor(req))).devices.find(entry => `device:${entry.id}` === id) : null;
    const ok = item.status === 'connected';
    const message = device
      ? ok ? 'The device checked in recently.' : `The device has not checked in within ${REACHABLE_MINUTES} minutes${device.lastSeenAt ? `. Last seen ${new Date(device.lastSeenAt).toISOString()}` : ' and has never reported'}.`
      : ok ? 'This channel is set up and verified.' : `${item.statusLabel}. ${item.note}`;
    await database.query(
      `INSERT INTO user_automation_audit(id,user_id,automation_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,NULL,$2,$3,'integration.test',$4,$5::jsonb)`,
      [crypto.randomUUID(), actor(req), role(req) || null, ok ? 'SUCCESS' : 'FAILED', JSON.stringify({integration: id})]);
    res.json({ok, checkedAt: new Date().toISOString(), message, sentMessage: false, sentCommand: false});
  }));

  return router;
}

module.exports = {createUserIntegrationsRouter};
