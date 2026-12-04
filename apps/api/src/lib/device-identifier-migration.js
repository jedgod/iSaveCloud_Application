'use strict';
/**
 * Re-protects device identifiers written by older code and backfills the one-device-one-account registry.
 *
 * For every device it:
 *  - reads each identifier from whichever legacy form holds it (plaintext column, base64 "encrypted" value, 3-part ciphertext
 *    keyed from JWT_SECRET, or the current versioned form);
 *  - writes it back only as versioned AES-256-GCM ciphertext, NULLs the plaintext columns, replaces the unsalted SHA-256 with the keyed hash,
 *    and removes the legacy *Protected / *Hash metadata keys;
 *  - rewrites ownership_identifier_evidence hashes (keyed) when that table exists;
 *  - claims the identifiers in device_identifier_registry and REPORTS (does not resolve) accounts that already clash.
 * Run it inside one transaction (the CLI rolls back unless --apply). A row whose ciphertext cannot be decrypted is left untouched and listed.
 */
const {
  decodeLegacyBase64,
  decryptIdentifier,
  emptyToNull,
  protectIdentifiers,
} = require('./device-identifiers');
const {claimIdentifiers} = require('./device-conflicts');

const LEGACY_METADATA_KEYS = [
  'vendorIdentifierProtected', 'vendorIdentifierHash', 'imei2Protected', 'imei2Hash',
  'eidProtected', 'eidHash', 'iccidProtected', 'iccidHash',
];
const CURRENT_FORM = /^v\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * Reads a value from any known form. `plain` is a plaintext column value (taken as is); the remaining sources are protected values
 * (current ciphertext, 3-part legacy ciphertext, or legacy base64). Returns {value, undecryptable}.
 */
function readAny(plain, ...protectedSources) {
  const plainText = String(plain ?? '').trim();
  if (plainText) return {value: plainText, undecryptable: false};
  let sawCiphertext = false;
  for (const source of protectedSources) {
    const text = String(source ?? '').trim();
    if (!text) continue;
    const decrypted = decryptIdentifier(text);
    if (decrypted) return {value: decrypted, undecryptable: false};
    if (text.includes('.')) {
      sawCiphertext = true; // ciphertext (any generation) that could not be opened
      continue;
    }
    const decoded = decodeLegacyBase64(text);
    if (decoded) return {value: decoded, undecryptable: false};
  }
  return {value: null, undecryptable: sawCiphertext};
}

function needsWork(row, meta) {
  if (emptyToNull(row.serialNumber) || emptyToNull(row.imei)) return true;
  for (const column of [row.serial_number_encrypted, row.imei_encrypted]) {
    if (emptyToNull(column) && !CURRENT_FORM.test(column)) return true;
  }
  if (emptyToNull(row.imei_hash) && !String(row.imei_hash).startsWith('h1:')) return true;
  if (LEGACY_METADATA_KEYS.some(key => meta[key] != null)) return true;
  for (const key of ['vendorIdentifierEncrypted', 'pushTokenEncrypted', 'serialNumberEncrypted', 'imei1Encrypted', 'imei2Encrypted', 'eidEncrypted', 'iccidEncrypted']) {
    if (emptyToNull(meta[key]) && !CURRENT_FORM.test(meta[key])) return true;
  }
  return false;
}

async function reprotectLegacyDevices(client) {
  const summary = {scanned: 0, reprotected: 0, alreadyCurrent: 0, undecryptable: [], registryClaimed: 0, conflicts: []};
  const hasEvidence = (await client.query("SELECT to_regclass('ownership_identifier_evidence') IS NOT NULL AS present")).rows[0].present;
  const devices = await client.query('SELECT * FROM devices ORDER BY "createdAt" FOR UPDATE');

  for (const row of devices.rows) {
    summary.scanned += 1;
    const meta = row.registration_metadata && typeof row.registration_metadata === 'object' ? row.registration_metadata : {};

    const serial = readAny(row.serialNumber, row.serial_number_encrypted, meta.serialNumberEncrypted);
    const imei1 = readAny(row.imei, row.imei_encrypted, meta.imei1Encrypted);
    const imei2 = readAny(null, meta.imei2Encrypted, meta.imei2Protected);
    const eid = readAny(null, meta.eidEncrypted, meta.eidProtected);
    const iccid = readAny(null, meta.iccidEncrypted, meta.iccidProtected);
    const vendor = readAny(null, meta.vendorIdentifierEncrypted, meta.vendorIdentifierProtected);
    const push = readAny(null, meta.pushTokenEncrypted);
    const undecryptable = [serial, imei1, imei2, eid, iccid, vendor, push].some(item => item.undecryptable);
    if (undecryptable) {
      summary.undecryptable.push(row.id);
      continue;
    }

    const protectedIds = protectIdentifiers({
      imei: imei1.value, imei2: imei2.value, serialNumber: serial.value, eid: eid.value, iccid: iccid.value, vendorIdentifier: vendor.value,
    });

    if (needsWork(row, meta)) {
      const nextMeta = {...meta};
      for (const key of LEGACY_METADATA_KEYS) delete nextMeta[key];
      const set = (key, protectedField) => { if (protectedField.encrypted) nextMeta[key] = protectedField.encrypted; };
      set('serialNumberEncrypted', protectedIds.serial);
      set('imei1Encrypted', protectedIds.imei1);
      set('imei2Encrypted', protectedIds.imei2);
      set('eidEncrypted', protectedIds.eid);
      set('iccidEncrypted', protectedIds.iccid);
      set('vendorIdentifierEncrypted', protectedIds.vendor);
      if (push.value) nextMeta.pushTokenEncrypted = protectIdentifiers({vendorIdentifier: push.value}).vendor.encrypted;
      await client.query(
        `UPDATE devices SET "serialNumber" = NULL, imei = NULL, serial_number_encrypted = $2, imei_encrypted = $3, imei_hash = $4,
                registration_metadata = $5::jsonb WHERE id = $1`,
        [row.id, protectedIds.serial.encrypted, protectedIds.imei1.encrypted, protectedIds.imei1.hash, JSON.stringify(nextMeta)],
      );
      summary.reprotected += 1;
    } else {
      summary.alreadyCurrent += 1;
    }

    if (hasEvidence) {
      const byType = {EID: eid.value, ICCID: iccid.value, IMEI_1: imei1.value, IMEI_2: imei2.value, SERIAL_NUMBER: serial.value};
      for (const [identifierType, value] of Object.entries(byType)) {
        if (!value) continue;
        const hashed = protectIdentifiers(identifierType.startsWith('IMEI') ? {imei: value} : identifierType === 'EID' ? {eid: value} : identifierType === 'ICCID' ? {iccid: value} : {serialNumber: value});
        const field = identifierType.startsWith('IMEI') ? hashed.imei1 : identifierType === 'EID' ? hashed.eid : identifierType === 'ICCID' ? hashed.iccid : hashed.serial;
        await client.query(
          'UPDATE ownership_identifier_evidence SET value_hash = $3 WHERE "deviceId" = $1 AND identifier_type = $2',
          [row.id, identifierType, field.hash],
        );
      }
    }

    const claims = [
      {type: 'IMEI', hash: protectedIds.imei1.hash}, {type: 'IMEI', hash: protectedIds.imei2.hash},
      {type: 'SERIAL_NUMBER', hash: protectedIds.serial.hash}, {type: 'EID', hash: protectedIds.eid.hash},
    ];
    for (const claim of claims) {
      if (!claim.hash) continue;
      const result = await claimIdentifiers(client, {userId: row.userId, deviceId: row.id, claims: [claim]});
      if (result.ok) summary.registryClaimed += 1;
      else if (result.existingDeviceId !== row.id) {
        summary.conflicts.push({deviceId: row.id, existingDeviceId: result.existingDeviceId, identifierType: result.identifierType, sameUser: result.sameUser});
      }
    }
  }
  return summary;
}

module.exports = {reprotectLegacyDevices};
