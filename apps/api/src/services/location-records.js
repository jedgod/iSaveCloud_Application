'use strict';
/**
 * One place that validates, orders and stores device position reports, so the mobile app's channel and the device agent's channel
 * behave identically: same checks, same provenance, same ordering, same events.
 *
 * - A report is "unavailable" when a coordinate is missing/not numeric/out of range. 0,0 is a real place and is accepted.
 * - The device's own capture time (recordedAt / capturedAt / timestamp) is honoured, so a report that was queued offline and arrives late
 *   is stored at the time it was taken and cannot overwrite a newer position. Capture times more than 5 minutes in the future are
 *   clamped to "now" (device clock wrong or spoofed); older than 30 days is refused.
 * - Implausible jumps (over MAX_SPEED_KMH between consecutive reports, ignoring GPS jitter under 1 km) are flagged, stored and audited.
 */
const crypto = require('node:crypto');

const MAX_FUTURE_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FRESH_MS = 15 * 60 * 1000;
const MAX_SPEED_KMH = 1200; // faster than a commercial jet: treat as spoofed or corrupt
const JITTER_KM = 1;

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
  const battery = Number.isFinite(batteryRaw) && batteryRaw >= 0 && batteryRaw <= 100 ? batteryRaw : null;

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
  return {
    ok: true,
    report: {
      lat, lng, accuracy, battery, clockSkew, recordedAt,
      address: body.address ? String(body.address).slice(0, 300) : null,
      networkType: body.networkType ? String(body.networkType).slice(0, 40) : null,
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

/**
 * Inserts one report inside the caller's transaction. Returns the stored row plus:
 *   isNewest   - false when the device already has a newer position (an out-of-order/offline report): do not move live markers
 *   suspicious - true when the jump from the previous position is physically implausible
 */
async function recordLocation(client, { userId, deviceId, report, source, createId = () => crypto.randomUUID() }) {
  const previous = (await client.query(
    `SELECT lat::double precision AS lat, lng::double precision AS lng, "recordedAt" FROM device_locations
      WHERE "deviceId" = $1 AND "userId" = $2 AND "recordedAt" <= NOW() ORDER BY "recordedAt" DESC LIMIT 1`,
    [deviceId, userId])).rows[0] || null;
  // Computed in the database clock from the report's age, so the timestamp is right whatever time zone the server or database uses.
  const ageSeconds = Math.max(0, (Date.now() - report.recordedAt.getTime()) / 1000);
  const inserted = (await client.query(
    `INSERT INTO device_locations (id, "userId", "deviceId", lat, lng, address, accuracy, battery, "networkType", source, "recordedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, NOW() - make_interval(secs => $11::double precision)) RETURNING *`,
    [createId(), userId, deviceId, report.lat, report.lng, report.address, report.accuracy, report.battery, report.networkType, source, ageSeconds])).rows[0];

  const isNewest = !previous || new Date(inserted.recordedAt).getTime() >= new Date(previous.recordedAt).getTime();
  let speed = null;
  if (previous && isNewest) speed = impliedSpeedKmh(previous, { lat: report.lat, lng: report.lng, recordedAt: inserted.recordedAt });
  return { row: inserted, isNewest, suspicious: speed !== null && speed > MAX_SPEED_KMH, speedKmh: speed };
}

/**
 * Retention: deletes position history older than `days`, EXCEPT positions inside the window of a recovery case that is still open
 * (they are evidence) . Opt-in (the server only runs it when LOCATION_RETENTION_DAYS is set). Returns the number of rows removed.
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

module.exports = { validateLocationReport, classifyFreshness, impliedSpeedKmh, distanceKm, recordLocation, purgeExpiredLocations, MAX_SPEED_KMH, FRESH_MS };
