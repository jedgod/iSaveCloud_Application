// Client-side mirror of apps/api/src/lib/device-identifier-quality.js, for immediate feedback in the registration form.
// The API is authoritative and applies the same rules again; keep the two in step.
//
// Why: "one physical device, one account" claims a hash of the IMEI/serial. A placeholder ("N/A", "unknown", 00000000) is the same hash for
// everyone who types it, so unrelated people would collide; an invented number would let one phone register twice under made-up values.

const PLACEHOLDER_WORDS = new Set([
  'NA', 'NONE', 'NULL', 'NIL', 'NAN', 'UNKNOWN', 'UNAVAILABLE', 'NOTAVAILABLE', 'NOTAPPLICABLE', 'NOTSPECIFIED', 'NONESPECIFIED', 'UNDEFINED',
  'UNSET', 'TBD', 'TEST', 'TESTING', 'DEFAULT', 'DEFAULTSTRING', 'EMPTY', 'BLANK', 'NOSERIAL', 'NOSERIALNUMBER', 'SERIAL', 'SERIALNUMBER',
  'IMEI', 'DEVICE', 'PHONE', 'MOBILE', 'ANDROID', 'IPHONE', 'SAMSUNG', 'APPLE', 'SYSTEMSERIALNUMBER', 'TOBEFILLEDBYOEM',
  'XXXXXXXX', 'REDACTED', 'HIDDEN', 'PRIVATE', 'ASKEDFOR', 'PLACEHOLDER', 'SAMPLE', 'DEMO', 'EXAMPLE', 'FAKE', 'DUMMY',
]);

const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
const isRepeated = (text: string) => text.length > 1 && /^(.)\1+$/.test(text);

function isPlainRun(text: string): boolean {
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

export function luhnValid(digits: string): boolean {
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

/** @returns a message when the IMEI cannot be genuine, otherwise null. Empty is fine (the field is optional). */
export function imeiProblem(value: string): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  if (!/^[\d\s-]+$/.test(raw)) return 'IMEI may contain digits only.';
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 15) return 'IMEI must contain exactly 15 digits.';
  if (isRepeated(digits)) return 'IMEI looks like a placeholder, not a real number.';
  if (!luhnValid(digits)) return 'IMEI is not valid (the check digit does not match). Dial *#06# on the phone to read it.';
  return null;
}

export function serialProblem(value: string): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  const text = normalize(raw);
  if (PLACEHOLDER_WORDS.has(text)) return 'Serial number looks like a placeholder. Leave it empty if you cannot read it from the device.';
  if (text.length < 6) return 'Serial number is too short to identify one device (at least 6 letters or digits).';
  if (isRepeated(text) || /^0+$/.test(text) || isPlainRun(text)) return 'Serial number looks like a placeholder, not a real number.';
  return null;
}

export function identifierProblem(ids: {imei?: string; serialNumber?: string}): string | null {
  return imeiProblem(ids.imei || '') || serialProblem(ids.serialNumber || '');
}

/** Turns an error from the registration call into something a person can act on. */
export function describeRegistrationError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  let body: {error?: string; code?: string} = {};
  try {
    body = JSON.parse(raw);
  } catch {
    /* not JSON */
  }
  if (body.code === 'DEVICE_ALREADY_REGISTERED') {
    return 'This device is already registered on your account. Open My Devices to manage it instead of registering it again.';
  }
  if (body.code === 'DEVICE_REGISTRATION_CONFLICT') {
    return body.error || 'This device cannot be registered with the details provided. Our team has been notified and may contact you.';
  }
  if (body.code === 'IDENTIFIER_INVALID' && body.error) return body.error;
  return body.error || raw;
}
