'use strict';
// Lost Mode proximity engine (policy section 4): boundaries, uncertainty, and location quality.
const {evaluateProximity} = require('../src/lost-mode/proximity.cjs');
const {haversineMiles, haversineKm} = require('../src/lost-mode/geo.cjs');

const NOW = Date.parse('2026-12-05T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const MILE_DEG_LAT = 1 / 69.0934; // one statute mile in degrees of latitude on the 6371.0088 km sphere

function fix(latOffsetMiles, extra = {}) {
  return {lat: 40 + latOffsetMiles * MILE_DEG_LAT, lng: -75, accuracyM: 10, recordedAt: ago(30_000), source: 'gps', ...extra};
}
const run = (initiator, target, extra = {}) => evaluateProximity({initiator, target, now: NOW, ...extra});

describe('distance calculation', () => {
  test('haversine matches a known distance (London to Paris, about 343.5 km)', () => {
    const km = haversineKm({lat: 51.5074, lng: -0.1278}, {lat: 48.8566, lng: 2.3522});
    expect(km).toBeGreaterThan(342.5);
    expect(km).toBeLessThan(344.5);
  });
  test('the test helper places points the stated number of miles apart', () => {
    expect(haversineMiles(fix(0), fix(5))).toBeCloseTo(5, 3);
  });
});

describe('the 5-mile threshold', () => {
  test('0 to 5 miles requires verification, it is not a denial', () => {
    for (const miles of [0, 0.001, 1, 4.99]) {
      const result = run(fix(0), fix(miles));
      expect(result.status).toBe('WITHIN_THRESHOLD');
      expect(result.passed).toBe(false);
    }
  });

  test('exactly at the threshold never passes (within or uncertain, both need verification)', () => {
    const result = run(fix(0), fix(5));
    expect(['WITHIN_THRESHOLD', 'UNCERTAIN']).toContain(result.status);
    expect(result.passed).toBe(false);
  });

  test('a phone taken from a table a few feet away is WITHIN_THRESHOLD', () => {
    expect(run(fix(0), fix(0.001)).status).toBe('WITHIN_THRESHOLD');
  });

  test('well beyond 5 miles with good accuracy passes the distance condition', () => {
    const result = run(fix(0), fix(6));
    expect(result.status).toBe('PASSED');
    expect(result.passed).toBe(true);
    expect(result.lowerBoundMiles).toBeGreaterThan(5);
  });

  test('a distance just above 5 miles is not rounded up into a pass when uncertainty overlaps', () => {
    // 5.01 miles measured, 10 m + 10 m accuracy = 0.0124 miles: the lower bound is 4.9976, inside the threshold.
    const result = run(fix(0), fix(5.01));
    expect(result.status).toBe('UNCERTAIN');
    expect(result.passed).toBe(false);
    expect(result.reasons).toEqual(['LOCATION_UNCERTAINTY_OVERLAPS_THRESHOLD']);
  });

  test('passes only when the conservative lower bound is strictly greater than the threshold', () => {
    const accuracy = 50; // metres each
    const margin = (2 * accuracy) / 1609.344;
    expect(run(fix(0, {accuracyM: accuracy}), fix(5 + margin + 0.001, {accuracyM: accuracy})).status).toBe('PASSED');
    expect(run(fix(0, {accuracyM: accuracy}), fix(5 + margin - 0.001, {accuracyM: accuracy})).status).toBe('UNCERTAIN');
  });

  test('a configured 10-mile policy moves the boundary but keeps the same rules', () => {
    expect(run(fix(0), fix(7), {thresholdMiles: 10}).status).toBe('WITHIN_THRESHOLD');
    expect(run(fix(0), fix(11), {thresholdMiles: 10}).status).toBe('PASSED');
  });
});

describe('location quality', () => {
  test.each([
    ['missing initiator fix', null, fix(20), 'INITIATOR_LOCATION_MISSING'],
    ['missing target fix', fix(0), null, 'TARGET_LOCATION_MISSING'],
    ['stale initiator fix (6 minutes)', fix(0, {recordedAt: ago(6 * 60_000)}), fix(20), 'INITIATOR_LOCATION_STALE'],
    ['stale target fix: an offline device', fix(0), fix(20, {recordedAt: ago(2 * 3600_000)}), 'TARGET_LOCATION_STALE'],
    ['coarse accuracy (500 m)', fix(0, {accuracyM: 500}), fix(20), 'INITIATOR_LOCATION_INACCURATE'],
    ['unknown accuracy', fix(0, {accuracyM: undefined}), fix(20), 'INITIATOR_LOCATION_ACCURACY_UNKNOWN'],
    ['IP-only location', fix(0, {source: 'ip_geolocation'}), fix(20), 'INITIATOR_LOCATION_IP_ONLY'],
    ['IP-only target location', fix(0), fix(20, {source: 'ip'}), 'TARGET_LOCATION_IP_ONLY'],
    ['no source given', fix(0, {source: ''}), fix(20), 'INITIATOR_LOCATION_SOURCE_UNKNOWN'],
    ['timestamp from the future (spoof suspected)', fix(0, {recordedAt: new Date(NOW + 10 * 60_000).toISOString()}), fix(20), 'INITIATOR_LOCATION_FROM_FUTURE'],
    ['impossible coordinates', fix(0, {lat: 123}), fix(20), 'INITIATOR_LOCATION_INVALID'],
  ])('%s cannot satisfy the location condition', (_name, initiator, target, reason) => {
    const result = run(initiator, target);
    expect(result.status).toBe('LOCATION_UNRELIABLE');
    expect(result.passed).toBe(false);
    expect(result.reasons).toContain(reason);
    expect(result.measuredMiles).toBeNull();
  });

  test('an offline target is reported as last known with its timestamp, never as current', () => {
    const recordedAt = ago(2 * 3600_000);
    const result = run(fix(0), fix(20, {recordedAt}));
    expect(result.targetLocation).toEqual({recordedAt, current: false, accuracyM: 10, source: 'gps'});
    expect(run(fix(0), fix(20)).targetLocation.current).toBe(true);
  });

  test('the default freshness and accuracy targets are configurable engineering values', () => {
    const result = run(fix(0, {accuracyM: 150}), fix(20), {maxAccuracyM: 200});
    expect(result.status).toBe('PASSED');
  });
});
