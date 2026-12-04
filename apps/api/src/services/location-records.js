'use strict';
/**
 * THE one place device position reports are validated, ordered, stored, audited and announced. Every writer goes through it:
 *   POST /mobile/location/heartbeat       (phone app)               source MOBILE_REALTIME
 *   POST /device-agent/location-heartbeat (device agent)            source DEVICE_AGENT
 *   POST /device-agent/heartbeat          (GPS inside a heartbeat)  source DEVICE_HEARTBEAT
 *   POST /recovery/locations              (recovery case report)    source RECOVERY_REPORT
 *   POST /devices/locations               (manual entry)            source PANEL
 * All of them write the same table (device_locations). Dashboard, My Devices and Recovery read it, so they cannot disagree.
 * Device signature (R6) and ownership checks sit in front of these routes; see index.js and the route handlers.
 *
 * Rules:
 * - A report is "unavailable" when a coordinate is missing/not numeric/out of range. 0,0 is a real place and is accepted.
 * - The device's own capture time (recordedAt / capturedAt / timestamp) is honoured, so a report queued offline and delivered late is
 *   stored at the time it was taken and cannot overwrite a newer position. A capture time more than 5 minutes in the future is
 *   clamped to "now"; older than 30 days is refused.
 * - An implausible jump (over MAX_SPEED_KMH between consecutive reports, ignoring GPS jitter under 1 km) is flagged: stored with
 *   suspicious = true, audited, and shown as such on the maps. It is a heuristic signal, not proof of spoofing, and never blocks a report.
 * - An authenticated GPS report is the device's claim about where it is; it is not proof of physical location.
 */
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const MAX_FUTURE_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FRESH_MS = 15 * 60 * 1000;
const MAX_SPEED_KMH = 1200; // faster than a commercial jet: treat as spoofed or corrupt
const JITTER_KM = 1;

/** In-process pub/sub for the live location streams (server-sent events). */
const emitter = new EventEmitter();
emitter.setMaxListeners(500);

const asNumber = (value) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  return Number(value);
};

/** Returns {ok:true, report} or {ok:false, code, error}. `now` is injectable for tests. */
function validateLocationReport(body = {}, now = new Date()) {
  const lat = asNumber(body.latitude ?? body.lat);
  const lng = asNumber(body.longitude ?? body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, code: 'LOCATION_UNAVAILABLE', error: 'latitude and longitude are required numbers' };
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { ok: false, code: 'LOCATION_OUT_OF_RANGE', error: 'latitude/longitude are out of range' };

  const accuracyRaw = asNumber(body.accuracy);
  const accuracy = Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? accuracyRaw : null;
  const batteryRaw = asNumber(body.battery);
  const battery = Number.isFinite(batteryRaw) && batteryRaw >= 0 && batteryRaw <= 100 ? Math.round(batteryRaw) : null;

  let recordedAt = now;
  let clockSkew = false;
  const captured = body.recordedAt ?? body.capturedAt ?? body.timestamp;
  if (captured !== undefined && captured !== null && captured !== '') {
    const parsed = new Date(typeof captured === 'number' ? captured : String(captured));
    if (Number.isNaN(parsed.getTime())) return { ok: false, code: 'LOCATION_BAD_TIME', error: 'recordedAt is not a valid time' };
    if (now.getTime() - parsed.getTime() > MAX_AGE_MS) return { ok: false, code: 'LOCATION_TOO_OLD', error: 'The report is older than 30 days' };
    if (parsed.getTime() - now.getTime() > MAX_FUTURE_MS) clockSkew = true; // keep "now"
    else recordedAt = parsed;
  }
  const text = (value, max) => (value ? String(value).slice(0, max) : null);
  return {
    ok: true,
    report: {
      lat, lng, accuracy, battery, clockSkew, recordedAt,
      address: text(body.address, 300),
      networkType: text(body.networkType, 40),
      city: text(body.city, 120),
      region: text(body.region, 120),
      country: text(body.country, 120),
      markerColor: text(body.markerColor, 20),
    },
  };
}

function classifyFreshness(recordedAt, now = new Date()) {
  if (!recordedAt) return 'unavailable';
  const time = new Date(recordedAt).getTime();
  if (!Number.isFinite(time)) return 'unavailable';
  return now.getTime() - time <= FRESH_MS ? 'recent' : 'stale';
}

function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Speed in km/h between two positions with times, or null when it cannot be judged. */
function impliedSpeedKmh(previous, next) {
  const dtHours = (new Date(next.recordedAt).getTime() - new Date(previous.recordedAt).getTime()) / 3_600_000;
  if (!(dtHours > 0)) return null;
  const km = distanceKm(previous, next);
  if (km < JITTER_KM) return 0;
  return km / Math.max(dtHours, 1 / 3600);
}

let schemaReady = null;
/** The table definition lives here so every writer (and every database, including a fresh one) gets the same shape. Idempotent. */
function ensureLocationSchema(client) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS device_locations (
          id TEXT PRIMARY KEY,
          "userId" TEXT NOT NULL,
          "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          lat DOUBLE PRECISION NOT NULL,
          lng DOUBLE PRECISION NOT NULL,
          address TEXT,
          accuracy DOUBLE PRECISION,
          battery INTEGER,
          "networkType" TEXT,
          source TEXT NOT NULL DEFAULT 'DEVICE_AGENT',
          "recordedAt" TIMESTAMP NOT NULL DEFAULT NOW()
        )`);
      for (const column of ['city TEXT', 'region TEXT', 'country TEXT', `"markerColor" TEXT DEFAULT 'blue'`, 'suspicious BOOLEAN NOT NULL DEFAULT FALSE']) {
        await client.query(`ALTER TABLE device_locations ADD COLUMN IF NOT EXISTS ${column}`);
      }
      await client.query('CREATE INDEX IF NOT EXISTS idx_device_locations_device_time ON device_locations("deviceId", "recordedAt" DESC)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_device_locations_user_time ON device_locations("userId", "recordedAt" DESC)');
    })().catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

/**
 * Inserts one report inside the caller's transaction. Returns the stored row plus:
 *   isNewest   - false when the device already has a newer position (an out-of-order/offline report): do not move live markers
 *   suspicious - true when the jump from the previous position is physically implausible (also stored on the row)
 */
async function recordLocation(client, { userId, deviceId, report, source, createId = () => crypto.randomUUID() }) {
  await ensureLocationSchema(client);
  const previous = (await client.query(
    `SELECT lat::double precision AS lat, lng::double precision AS lng, "recordedAt" FROM device_locations
      WHERE "deviceId" = $1 AND "userId" = $2 AND "recordedAt" <= NOW() ORDER BY "recordedAt" DESC LIMIT 1`,
    [deviceId, userId])).rows[0] || null;
  const isNewest = !previous || report.recordedAt.getTime() >= new Date(previous.recordedAt).getTime();
  const speed = previous && isNewest ? impliedSpeedKmh(previous, { lat: report.lat, lng: report.lng, recordedAt: report.recordedAt }) : null;
  const suspicious = speed !== null && speed > MAX_SPEED_KMH;
  // Computed in the database clock from the report's age, so the timestamp is right whatever time zone the server or database uses.
  const ageSeconds = Math.max(0, (Date.now() - report.recordedAt.getTime()) / 1000);
  const row = (await client.query(
    `INSERT INTO device_locations (id, "userId", "deviceId", lat, lng, address, city, region, country, accuracy, battery, "networkType", "markerColor", source, suspicious, "recordedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, NOW() - make_interval(secs => $16::double precision)) RETURNING *`,
    [createId(), userId, deviceId, report.lat, report.lng, report.address, report.city ?? null, report.region ?? null, report.country ?? null,
      report.accuracy, report.battery, report.networkType, report.markerColor || 'blue', source, suspicious, ageSeconds])).rows[0];
  return { row, isNewest, suspicious, speedKmh: speed };
}

/** Device audit entry for an accepted report (inside the same transaction). A flagged report is audited as a WARNING. */
async function auditLocation(client, { userId, deviceId, report, stored, source, commandId = null, createId = () => crypto.randomUUID() }) {
  await client.query(
    `INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [createId(), userId, deviceId, commandId,
      stored.suspicious ? 'LOCATION_SUSPICIOUS_MOVEMENT' : `LOCATION_REPORT_${source}`,
      stored.suspicious ? 'WARNING' : 'INFO',
      JSON.stringify({ lat: report.lat, lng: report.lng, accuracy: report.accuracy, source, clockSkew: report.clockSkew || undefined, impliedSpeedKmh: stored.suspicious ? Math.round(stored.speedKmh) : undefined })]);
}

/** Announces a stored report to the live streams (call after COMMIT). An older report is stored but never moves a live marker. */
function publishLocation({ userId, deviceId, report, stored }) {
  if (!stored.isNewest) return false;
  emitter.emit('location', {
    deviceId, userId, lat: report.lat, lng: report.lng,
    accuracy: report.accuracy ?? undefined,
    suspicious: stored.suspicious || undefined,
    updatedAt: new Date(stored.row.recordedAt).toISOString(),
  });
  return true;
}

/**
 * Retention: deletes position history older than `days`, EXCEPT positions inside the window of a recovery case that is still open
 * (they are evidence). Opt-in (the server only runs it when LOCATION_RETENTION_DAYS is set). Returns the number of rows removed.
 */
async function purgeExpiredLocations(pool, { days }) {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 1) throw new Error('retention days must be at least 1');
  const result = await pool.query(
    `DELETE FROM device_locations dl
      WHERE dl."recordedAt" < NOW() - make_interval(days => $1::int)
        AND NOT EXISTS (
          SELECT 1 FROM recovery_cases rc
           WHERE rc."deviceId" = dl."deviceId"
             AND UPPER(COALESCE(rc.status::text,'')) NOT IN ('RECOVERED','CLOSED','RESOLVED','CANCELLED')
             AND dl."recordedAt" >= rc."openedAt")`,
    [Math.floor(n)]);
  return result.rowCount;
}

module.exports = {
  emitter, validateLocationReport, classifyFreshness, impliedSpeedKmh, distanceKm, ensureLocationSchema,
  recordLocation, auditLocation, publishLocation, purgeExpiredLocations, MAX_SPEED_KMH, FRESH_MS,
};
