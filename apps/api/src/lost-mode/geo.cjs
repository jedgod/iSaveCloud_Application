'use strict';
/**
 * The single distance implementation for the server (policy 4.2: do not compute distance differently per client).
 * Haversine on a sphere: a = sin²(Δφ/2) + cos φ1 · cos φ2 · sin²(Δλ/2), d = 2R · asin(√a).
 * Spherical error against the WGS-84 ellipsoid is under 0.5 %, far inside the 100 m accuracy the policy accepts.
 */

const EARTH_RADIUS_KM = 6371.0088; // IUGG mean radius
const KM_PER_MILE = 1.609344;
const METRES_PER_MILE = 1609.344;

function haversineKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function haversineMiles(a, b) {
  return haversineKm(a, b) / KM_PER_MILE;
}

module.exports = {EARTH_RADIUS_KM, KM_PER_MILE, METRES_PER_MILE, haversineKm, haversineMiles};
