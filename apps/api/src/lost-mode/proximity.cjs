'use strict';
/**
 * Proximity check for Lost Mode (policy section 4). Pure: no I/O, so every boundary is unit-tested.
 *
 * Proximity is a risk and verification signal, never proof of theft and never a substitute for ownership,
 * authentication or authorization. The outcome only decides whether extra verification is needed:
 *
 *   PASSED                  the conservative lower bound of the separation is beyond the threshold
 *   WITHIN_THRESHOLD        the devices are measured at or inside the threshold
 *   UNCERTAIN               measured beyond the threshold, but the accuracy radii overlap it
 *   LOCATION_UNRELIABLE     a fix is missing, stale, too coarse, from the future or IP-derived
 *
 * D_lower = max(0, D_measured − accuracy_initiator − accuracy_target); PASSED only if D_lower > threshold.
 */

const {METRES_PER_MILE, haversineMiles} = require('./geo.cjs');

const DEFAULT_THRESHOLD_MILES = 5;
const MAX_CONFIGURABLE_THRESHOLD_MILES = 10;
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ACCURACY_M = 100;
const CLOCK_SKEW_MS = 60 * 1000;
// IP geolocation can never be the source of device coordinates (policy 4.2).
const IP_SOURCES = new Set(['ip', 'ip_geolocation', 'ip-geolocation', 'geoip', 'network_ip', 'ip_lookup']);

function readFix(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat ?? raw.latitude);
  const lng = Number(raw.lng ?? raw.lon ?? raw.longitude);
  const accuracyM = Number(raw.accuracyM ?? raw.accuracy);
  const recordedAt = raw.recordedAt ?? raw.timestamp ?? null;
  return {
    lat,
    lng,
    accuracyM,
    recordedAt: recordedAt ? new Date(recordedAt) : null,
    source: String(raw.source || '').trim().toLowerCase() || null,
  };
}

/** Why a fix cannot satisfy the location condition, or null when it can. `who` is 'INITIATOR' or 'TARGET'. */
function fixProblem(fix, who, {now, maxAgeMs, maxAccuracyM}) {
  if (!fix) return `${who}_LOCATION_MISSING`;
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) || Math.abs(fix.lat) > 90 || Math.abs(fix.lng) > 180) {
    return `${who}_LOCATION_INVALID`;
  }
  if (fix.source && IP_SOURCES.has(fix.source)) return `${who}_LOCATION_IP_ONLY`;
  if (!fix.source) return `${who}_LOCATION_SOURCE_UNKNOWN`;
  const time = fix.recordedAt ? fix.recordedAt.getTime() : NaN;
  if (!Number.isFinite(time)) return `${who}_LOCATION_UNTIMED`;
  if (time > now + CLOCK_SKEW_MS) return `${who}_LOCATION_FROM_FUTURE`;
  if (now - time > maxAgeMs) return `${who}_LOCATION_STALE`;
  if (!Number.isFinite(fix.accuracyM) || fix.accuracyM <= 0) return `${who}_LOCATION_ACCURACY_UNKNOWN`;
  if (fix.accuracyM > maxAccuracyM) return `${who}_LOCATION_INACCURATE`;
  return null;
}

function round(value, places = 3) {
  return Number.isFinite(value) ? Math.round(value * 10 ** places) / 10 ** places : null;
}

/**
 * @param {object} input
 * @param {object|null} input.initiator  fix from the initiating device, captured with OS/browser permission
 * @param {object|null} input.target     the target's latest stored fix (may be last known)
 * @param {number} [input.thresholdMiles]
 * @param {number} [input.now]
 * @param {number} [input.maxAgeMs]       freshness target (default 5 minutes)
 * @param {number} [input.maxAccuracyM]   accuracy target (default 100 m)
 */
function evaluateProximity({
  initiator,
  target,
  thresholdMiles = DEFAULT_THRESHOLD_MILES,
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  maxAccuracyM = DEFAULT_MAX_ACCURACY_M,
}) {
  const options = {now, maxAgeMs, maxAccuracyM};
  const a = readFix(initiator);
  const b = readFix(target);
  const targetTime = b?.recordedAt?.getTime();
  // An offline target is shown as LAST KNOWN with its timestamp, never as current (policy 4.2).
  const targetLocation = b && Number.isFinite(targetTime)
    ? {recordedAt: b.recordedAt.toISOString(), current: now - targetTime <= maxAgeMs && targetTime <= now + CLOCK_SKEW_MS, accuracyM: Number.isFinite(b.accuracyM) ? b.accuracyM : null, source: b.source}
    : null;

  const reasons = [fixProblem(a, 'INITIATOR', options), fixProblem(b, 'TARGET', options)].filter(Boolean);
  const base = {thresholdMiles, maxAgeMs, maxAccuracyM, targetLocation};
  if (reasons.length) {
    return {...base, status: 'LOCATION_UNRELIABLE', passed: false, reasons, measuredMiles: null, lowerBoundMiles: null};
  }

  const measuredMiles = haversineMiles(a, b);
  const lowerBoundMiles = Math.max(0, measuredMiles - (a.accuracyM + b.accuracyM) / METRES_PER_MILE);
  const result = {...base, measuredMiles: round(measuredMiles), lowerBoundMiles: round(lowerBoundMiles)};
  // Compare unrounded values: a distance a hair above the threshold must not be rounded up into a pass.
  if (lowerBoundMiles > thresholdMiles) return {...result, status: 'PASSED', passed: true, reasons: []};
  if (measuredMiles <= thresholdMiles) return {...result, status: 'WITHIN_THRESHOLD', passed: false, reasons: ['DEVICES_WITHIN_PROXIMITY_THRESHOLD']};
  return {...result, status: 'UNCERTAIN', passed: false, reasons: ['LOCATION_UNCERTAINTY_OVERLAPS_THRESHOLD']};
}

module.exports = {
  DEFAULT_MAX_ACCURACY_M,
  DEFAULT_MAX_AGE_MS,
  DEFAULT_THRESHOLD_MILES,
  IP_SOURCES,
  MAX_CONFIGURABLE_THRESHOLD_MILES,
  evaluateProximity,
};
