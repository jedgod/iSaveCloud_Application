'use strict';
/**
 * Quality checks for hardware identifiers typed or reported at device registration.
 *
 * Why this exists: "one physical device, one account" works by claiming a keyed hash of each identifier (see device-conflicts.js).
 * That only means something when the identifier really identifies one device:
 *   - A placeholder such as "N/A", "unknown" or "00000000" is the SAME hash for every user who types it, so two unrelated people would
 *     collide and a false ownership dispute would be opened against each other.
 *   - An invented IMEI/serial would let the same phone register twice under different made-up values and defeat the duplicate check.
 * So identifiers that cannot be genuine are refused with a clear message, and the person is told to leave the field empty instead.
 *
 * IMEI: 15 digits with a valid Luhn check digit (the GSMA definition), spaces and dashes tolerated.
 * Serial: at least 6 letters/digits, not a placeholder word, not one repeated character, not a plain 1-2-3 / A-B-C run.
 * EID: 32 digits, not one repeated digit.
 * This does not prove a number belongs to the person (nothing typed can); it removes the values that are certainly not real.
 */

const PLACEHOLDER_WORDS = new Set([
  'NA', 'NONE', 'NULL', 'NIL', 'NAN', 'UNKNOWN', 'UNAVAILABLE', 'NOTAVAILABLE', 'NOTAPPLICABLE', 'NOTSPECIFIED', 'NONESPECIFIED', 'UNDEFINED',
  'UNSET', 'TBD', 'TEST', 'TESTING', 'DEFAULT', 'DEFAULTSTRING', 'EMPTY', 'BLANK', 'NOSERIAL', 'NOSERIALNUMBER', 'SERIAL', 'SERIALNUMBER',
  'IMEI', 'DEVICE', 'PHONE', 'MOBILE', 'ANDROID', 'IPHONE', 'SAMSUNG', 'APPLE', 'SYSTEMSERIALNUMBER', 'TOBEFILLEDBYOEM', 'TOBEFILLEDBYOEM',
  'XXXXXXXX', 'REDACTED', 'HIDDEN', 'PRIVATE', 'ASKEDFOR', 'PLACEHOLDER', 'SAMPLE', 'DEMO', 'EXAMPLE', 'FAKE', 'DUMMY',
]);

const normalize = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const isRepeated = (text) => text.length > 1 && /^(.)\1+$/.test(text);

/** 123456789, 987654321, 0123456789, ABCDEFGH: every character is exactly one step from the previous one. */
function isPlainRun(text) {
  if (text.length < 5) return false;
  let up = true;
  let down = true;
  for (let i = 1; i < text.length; i += 1) {
    const step = text.charCodeAt(i) - text.charCodeAt(i - 1);
    if (step !== 1) up = false;
    if (step !== -1) down = false;
  }
  return up || down;
}

function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** @returns {{ok: true, normalized: string} | {ok: false, reason: string}} Empty input is fine (the field is simply not provided). */
function checkImei(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, normalized: '' };
  if (!/^[\d\s-]+$/.test(raw)) return { ok: false, reason: 'IMEI may contain digits only' };
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 15) return { ok: false, reason: 'IMEI must contain exactly 15 digits' };
  if (isRepeated(digits) || /^0+$/.test(digits)) return { ok: false, reason: 'IMEI looks like a placeholder, not a real number' };
  if (!luhnValid(digits)) return { ok: false, reason: 'IMEI is not valid (the check digit does not match); dial *#06# on the phone to read it' };
  return { ok: true, normalized: digits };
}

function checkSerial(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, normalized: '' };
  const text = normalize(raw);
  if (PLACEHOLDER_WORDS.has(text)) return { ok: false, reason: 'Serial number looks like a placeholder; leave it empty if you cannot read it from the device' };
  if (text.length < 6) return { ok: false, reason: 'Serial number is too short to identify one device (at least 6 letters or digits)' };
  if (isRepeated(text) || /^0+$/.test(text) || isPlainRun(text)) return { ok: false, reason: 'Serial number looks like a placeholder, not a real number' };
  return { ok: true, normalized: text };
}

function checkEid(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, normalized: '' };
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d{32}$/.test(digits)) return { ok: false, reason: 'EID must contain exactly 32 digits' };
  if (isRepeated(digits)) return { ok: false, reason: 'EID looks like a placeholder, not a real number' };
  return { ok: true, normalized: digits };
}

/** @returns {string|null} a client-safe message for the first unusable identifier, or null. */
function validateIdentifierQuality({ imei, imei2, serialNumber, eid } = {}) {
  const imei1Check = checkImei(imei);
  if (!imei1Check.ok) return imei1Check.reason;
  const imei2Check = checkImei(imei2);
  if (!imei2Check.ok) return `IMEI 2: ${imei2Check.reason.replace(/^IMEI /, '')}`;
  if (imei1Check.normalized && imei1Check.normalized === imei2Check.normalized) return 'IMEI 1 and IMEI 2 must be different numbers';
  const serialCheck = checkSerial(serialNumber);
  if (!serialCheck.ok) return serialCheck.reason;
  const eidCheck = checkEid(eid);
  if (!eidCheck.ok) return eidCheck.reason;
  return null;
}

module.exports = { checkImei, checkSerial, checkEid, luhnValid, validateIdentifierQuality, PLACEHOLDER_WORDS };
