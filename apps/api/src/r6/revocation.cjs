'use strict';
/**
 * Google's Android attestation status list (certificate serials that were revoked or suspended). The URL is fixed and fetched
 * over TLS from Google; it is never taken from evidence or configuration supplied by a client. Fails CLOSED: when the list cannot be
 * fetched (and no recent copy is cached) the check throws, so enrollment is refused rather than skipping revocation.
 */
const STATUS_URL = 'https://android.googleapis.com/attestation/status';
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });

// Google lists serials as lower-case hex without leading zeros; node prints upper-case hex.
const normalizeSerial = (serial) => String(serial).toLowerCase().replace(/^0+/, '') || '0';

function createGoogleRevocationChecker({ fetchImpl = globalThis.fetch, ttlMs = 60 * 60 * 1000, maxStaleMs = 6 * 60 * 60 * 1000, now = () => Date.now(), url = STATUS_URL } = {}) {
  let cache = null;
  async function load() {
    if (cache && now() - cache.at < ttlMs) return cache.entries;
    try {
      const res = await fetchImpl(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error('bad status');
      const body = await res.json();
      if (!body || typeof body.entries !== 'object' || body.entries === null) throw new Error('bad body');
      cache = { at: now(), entries: body.entries };
      return cache.entries;
    } catch {
      if (cache && now() - cache.at < maxStaleMs) return cache.entries;
      throw fail(503, 'ATTESTATION_STATUS_UNAVAILABLE', 'Attestation revocation status could not be checked');
    }
  }
  return async function isRevoked(serialHex) {
    const entries = await load();
    return Object.prototype.hasOwnProperty.call(entries, normalizeSerial(serialHex));
  };
}

module.exports = { createGoogleRevocationChecker, normalizeSerial, STATUS_URL };
