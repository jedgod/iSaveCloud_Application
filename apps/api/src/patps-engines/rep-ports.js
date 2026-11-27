'use strict';
/**
 * REP (Real-Time Endpoint Protection) ports. One instance per request, over ONE database transaction, so the event, its id reservation, any incident and the
 * audit all commit together or not at all: an agent whose ingest failed can retry the same event id.
 *
 * The agent is authenticated by the R6-signed agent middleware (req.verifiedDevice). On top of that each event carries its own ECDSA P-256 signature, made
 * with the device's active R6 hardware key over the exact raw event text; the stored event must be the very JSON that was signed.
 */
const {verifyP256} = require('../r6/crypto.cjs');
const {fail, loadTrustedDevice, appendEngineAudit} = require('./shared');

const sameJson = (a, b) => {
  const norm = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(norm).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${norm(v[k])}`).join(',')}}`);
  return norm(a) === norm(b);
};

function createRepPorts({client, verifiedDeviceId}) {
  let signedBody = null;
  return {
    async authenticateAgent({deviceId}) {
      if (!verifiedDeviceId || verifiedDeviceId !== deviceId) throw fail(401, 'AGENT_NOT_AUTHENTICATED');
      const owner = (await client.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
      if (!owner) throw fail(404, 'DEVICE_NOT_FOUND');
      const device = await loadTrustedDevice(client, owner.userId, deviceId);
      if (!device.platform) throw fail(422, 'DEVICE_PLATFORM_UNSUPPORTED', 'Endpoint protection does not support this device type.');
      return device;
    },

    async verifyEventSignature(device, body, signature) {
      const key = (await client.query(`SELECT public_key_pem FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [device.deviceId])).rows[0];
      if (!key || typeof body !== 'string' || !body || typeof signature !== 'string') return false;
      const ok = verifyP256(key.public_key_pem, body, signature);
      if (ok) signedBody = body;
      return ok;
    },

    async reserveEventId(tenantId, deviceId, eventId) {
      const res = await client.query('INSERT INTO endpoint_event_reservations (tenant_id, device_id, event_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tenantId, deviceId, String(eventId)]);
      return res.rowCount === 1;
    },

    async persistEvent(device, event) {
      let signed;
      try { signed = JSON.parse(signedBody || ''); } catch { signed = null; }
      if (!signed || !sameJson(signed, event)) throw fail(400, 'EVENT_BODY_MISMATCH', 'The stored event must be exactly what the device signed.');
      await client.query(
        'INSERT INTO endpoint_security_events (tenant_id, device_id, event_id, event_type, severity, occurred_at, payload) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)',
        [device.tenantId, device.deviceId, String(event.eventId), String(event.type), String(event.severity), new Date(event.occurredAt), JSON.stringify(event)]);
    },

    async createOrUpdateIncident({tenantId, deviceId, incidentType, severity, rationale, eventId}) {
      const updated = await client.query(
        `UPDATE endpoint_security_incidents SET updated_at = now(), severity = CASE WHEN array_position(ARRAY['LOW','MEDIUM','HIGH','CRITICAL'], $4) > array_position(ARRAY['LOW','MEDIUM','HIGH','CRITICAL'], severity) THEN $4 ELSE severity END
          WHERE tenant_id = $1 AND device_id = $2 AND incident_type = $3 AND status = 'OPEN'`, [tenantId, deviceId, incidentType, severity]);
      if (!updated.rowCount) {
        await client.query(
          `INSERT INTO endpoint_security_incidents (tenant_id, device_id, incident_type, severity, rationale, first_event_id) VALUES ($1,$2,$3,$4,$5,$6)`,
          [tenantId, deviceId, incidentType, severity, rationale, String(eventId)]);
      }
    },

    async appendAudit({tenantId, deviceId, action, eventId, outcome}) {
      await appendEngineAudit(client, {tenantId, actorId: `agent:${deviceId}`, deviceId, action, outcome, reason: `event ${eventId}`, payloadHash: null});
    },

    async persistDiskPosture(device, posture) {
      let signed;
      try { signed = JSON.parse(signedBody || ''); } catch { signed = null; }
      if (!signed || !sameJson(signed, posture)) throw fail(400, 'EVENT_BODY_MISMATCH', 'The stored posture must be exactly what the device signed.');
      await client.query(
        `INSERT INTO endpoint_disk_posture (tenant_id, device_id, state, mechanism, volume_id, collected_at, evidence_digest, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (tenant_id, device_id) DO UPDATE SET state = EXCLUDED.state, mechanism = EXCLUDED.mechanism, volume_id = EXCLUDED.volume_id, collected_at = EXCLUDED.collected_at,
           evidence_digest = EXCLUDED.evidence_digest, source = EXCLUDED.source`,
        [device.tenantId, device.deviceId, posture.state, posture.mechanism, posture.volumeId, new Date(posture.collectedAt), posture.evidenceDigest, 'SIGNED_AGENT']); // the source is what this server verified, not what the device claims
    },
  };
}

module.exports = {createRepPorts};
