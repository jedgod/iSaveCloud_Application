'use strict';
// Bounds for device registration input. Values the user types or the app reports must have a size, a range and, for URLs, an allowed shape.
// Includes every source the web registration wizard can send (manual, this phone, this computer, USB desktop agent).
const REGISTRATION_SOURCES = new Set(['manual', 'ios_auto_manual', 'mobile_auto_manual', 'mobile_auto', 'desktop_auto', 'usb_detected']);

const MAX_LENGTH = {
  name: 120, deviceName: 120, model: 120, brand: 120, modelNumber: 120, manufacturer: 120, osFamily: 40, osVersion: 40,
  color: 60, storageCapacity: 40, purchasedCapacity: 40, carrier: 80, purchaseCountry: 80, purchaseDate: 40, language: 40, region: 40,
  timeZone: 80, appVersion: 40, buildNumber: 40, appIdentifier: 160, installationId: 128, deviceFingerprint: 128, batteryState: 40,
  networkType: 40, ownershipType: 60, serialNumber: 64, imei: 20, imei2: 20, eid: 40, iccid: 32, vendorIdentifier: 128, esn: 40,
  appleCare: 80, purchasePrice: 40, pushToken: 512, notes: 1000, detectedAt: 40,
};
const URL_FIELDS = ['deviceImageUrl', 'customImageUrl', 'receiptUrl', 'invoiceUrl', 'warrantyCardUrl', 'devicePhotoUrl', 'deviceBoxPhotoUrl'];

/** Relative app path (/devices/x.svg) or an https URL. No javascript:, data:, http:, file: or protocol-relative values. */
function isAllowedUrl(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  if (text.length > 2048 || /[\u0000-\u001f\s]/.test(text)) return false;
  if (text.startsWith('/') && !text.startsWith('//') && !text.includes('\\')) return true;
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    return false;
  }
}

/** @returns {string|null} a client-safe message for the first problem, or null when the input is acceptable. */
function validateRegistrationInput(source, {allowedSources = REGISTRATION_SOURCES} = {}) {
  const input = source && typeof source === 'object' ? source : {};
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const value = input[field];
    if (value == null || value === '') continue;
    if (typeof value === 'object') return `${field} is not valid`;
    if (String(value).length > max) return `${field} must be at most ${max} characters`;
  }
  for (const field of URL_FIELDS) {
    if (!isAllowedUrl(input[field])) return `${field} must be an https URL or an app path`;
  }
  if (input.storageTotalGb != null && input.storageTotalGb !== '') {
    const gb = Number(input.storageTotalGb);
    if (!Number.isFinite(gb) || gb < 1 || gb > 100000) return 'storageTotalGb must be between 1 and 100000';
  }
  if (input.registrationSource != null && input.registrationSource !== '' && !allowedSources.has(String(input.registrationSource))) {
    return 'registrationSource is not recognised';
  }
  return null;
}

module.exports = {MAX_LENGTH, REGISTRATION_SOURCES, isAllowedUrl, validateRegistrationInput};
