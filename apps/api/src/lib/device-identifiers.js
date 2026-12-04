'use strict';
/**
 * Protection of hardware identifiers (IMEI, serial number, EID, ICCID, vendor id, push token).
 *
 *  - Encryption: AES-256-GCM with a VERSIONED, DEDICATED key.  Format  v<N>.<iv>.<tag>.<ciphertext>  (base64url parts).
 *    Keys:  DEVICE_IDENTIFIER_ENCRYPTION_KEY_V<N>  (base64, exactly 32 bytes);  DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION (default 1).
 *    Rotation: add V2, set the active version to 2, keep V1 configured until every row is re-protected.
 *  - Lookup hashes: HMAC-SHA-256 with a separate server secret (DEVICE_IDENTIFIER_HMAC_KEY), so a database copy alone cannot be used to
 *    test candidate IMEIs/serials offline. Format  h1:<hex>.  Input is "<type>|<normalized value>".
 *  - Legacy values written by older code (3-part ciphertext keyed from JWT_SECRET, base64 "encryption", unsalted SHA-256) can still be READ
 *    so existing rows keep working until the re-protection migration has run. Nothing legacy is ever written again.
 *  - In production the dedicated keys are mandatory (assertIdentifierKeysConfigured). Outside production a derived development key is used.
 */
const crypto = require('crypto');

const isProduction = () => process.env.NODE_ENV === 'production';

function emptyToNull(value) {
  const text = String(value ?? '').trim();
  return text ? text : null;
}

function normalizeIdentifier(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function activeVersion() {
  const version = Number.parseInt(process.env.DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION || '1', 10);
  return Number.isInteger(version) && version > 0 ? version : 1;
}

function legacySecret() {
  return process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY || process.env.JWT_SECRET || '';
}

function developmentKey(label) {
  const secret = legacySecret();
  if (!secret) return null;
  return crypto.createHash('sha256').update(`${label}:${secret}`).digest();
}

function versionedKey(version) {
  const configured = process.env[`DEVICE_IDENTIFIER_ENCRYPTION_KEY_V${version}`];
  if (configured) {
    const key = Buffer.from(configured, 'base64');
    if (key.length !== 32) throw new Error(`DEVICE_IDENTIFIER_ENCRYPTION_KEY_V${version} must be a base64 value of exactly 32 bytes`);
    return key;
  }
  if (isProduction()) throw new Error(`DEVICE_IDENTIFIER_ENCRYPTION_KEY_V${version} is required in production`);
  const dev = developmentKey(`device-identifier-v${version}`);
  if (!dev) throw new Error(`DEVICE_IDENTIFIER_ENCRYPTION_KEY_V${version} is required`);
  return dev;
}

function hmacKey() {
  const configured = process.env.DEVICE_IDENTIFIER_HMAC_KEY;
  if (configured) {
    if (configured.length < 32) throw new Error('DEVICE_IDENTIFIER_HMAC_KEY must be at least 32 characters');
    return Buffer.from(configured, 'utf8');
  }
  if (isProduction()) throw new Error('DEVICE_IDENTIFIER_HMAC_KEY is required in production');
  const dev = developmentKey('device-identifier-hmac');
  if (!dev) throw new Error('DEVICE_IDENTIFIER_HMAC_KEY is required');
  return dev;
}

/** Call at start-up in production: refuses to run on the silent JWT_SECRET fallback. */
function assertIdentifierKeysConfigured() {
  if (!isProduction()) return;
  versionedKey(activeVersion());
  hmacKey();
}

function encryptIdentifier(value) {
  const text = emptyToNull(value);
  if (!text) return null;
  const version = activeVersion();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', versionedKey(version), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [`v${version}`, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

function openGcm(key, ivPart, tagPart, dataPart) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
}

/** Returns the plaintext, or null when the value is absent / not decryptable (never throws). */
function decryptIdentifier(value) {
  const parts = String(value || '').split('.');
  try {
    if (parts.length === 4 && /^v\d+$/.test(parts[0])) {
      return openGcm(versionedKey(Number(parts[0].slice(1))), parts[1], parts[2], parts[3]);
    }
    if (parts.length === 3) {
      // Legacy: key = SHA-256(DEVICE_IDENTIFIER_ENCRYPTION_KEY or JWT_SECRET). Try both because production may have used either.
      const candidates = [process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY, process.env.JWT_SECRET].filter(Boolean);
      for (const secret of candidates) {
        try {
          return openGcm(crypto.createHash('sha256').update(secret).digest(), parts[0], parts[1], parts[2]);
        } catch {
          // try the next candidate
        }
      }
    }
  } catch {
    // fall through
  }
  return null;
}

/** Legacy "protection" was plain base64 (no dots). Decode only that shape. */
function decodeLegacyBase64(value) {
  const text = String(value || '');
  if (!text || text.includes('.') || !/^[A-Za-z0-9+/=]+$/.test(text)) return null;
  try {
    return Buffer.from(text, 'base64').toString('utf8') || null;
  } catch {
    return null;
  }
}

/** Keyed lookup hash. `scope` (for serial numbers: the manufacturer) keeps short generic serials of different brands apart. */
function keyedIdentifierHash(type, value, scope = '') {
  const normalized = normalizeIdentifier(value);
  if (!normalized) return null;
  const input = `${type}|${String(scope || '').toLowerCase().trim()}|${normalized}`;
  return `h1:${crypto.createHmac('sha256', hmacKey()).update(input).digest('hex')}`;
}

/** Unsalted hashes written by older code, used only to MATCH old rows until they are migrated. */
function legacyIdentifierHashes(value) {
  const normalized = normalizeIdentifier(value);
  const raw = emptyToNull(value);
  return [...new Set([normalized && crypto.createHash('sha256').update(normalized).digest('hex'), raw && crypto.createHash('sha256').update(raw).digest('hex')].filter(Boolean))];
}

/** Everything a registration needs to store for the identifiers it received. */
function protectIdentifiers(source, scope = '') {
  const field = (type, value, scopeValue = '') => ({
    encrypted: encryptIdentifier(value),
    hash: keyedIdentifierHash(type, value, scopeValue),
    present: Boolean(emptyToNull(value)),
  });
  return {
    imei1: field('IMEI', source.imei),
    imei2: field('IMEI', source.imei2),
    serial: field('SERIAL_NUMBER', source.serialNumber, scope),
    eid: field('EID', source.eid),
    iccid: field('ICCID', source.iccid),
    vendor: field('VENDOR_ID', source.vendorIdentifier),
  };
}

module.exports = {
  assertIdentifierKeysConfigured,
  decodeLegacyBase64,
  decryptIdentifier,
  emptyToNull,
  encryptIdentifier,
  keyedIdentifierHash,
  legacyIdentifierHashes,
  normalizeIdentifier,
  protectIdentifiers,
};
