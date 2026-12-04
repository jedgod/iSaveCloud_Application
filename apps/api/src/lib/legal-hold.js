'use strict';
// Legal hold: a backup flagged `metadata.legalHold = true` must never be deleted, by any route or worker, until the hold is
// explicitly released (releasing needs recent step-up and is audited). Enforcement is layered:
//   1. every delete path calls assertNotOnLegalHold() on the row it has locked (SELECT ... FOR UPDATE), and
//   2. the DELETE statement itself carries NOT_ON_HOLD_SQL, so a race or a forgotten check still cannot remove a held backup.
// Fail closed: an unreadable or unexpected flag value counts as held.

// Two independent flags, either one blocks deletion: `legalHold` (set and released by staff/owners through the legal-hold routes) and `securityHold` (set when a device is
// quarantined after a reset or tamper signal, released only by the ARPE release workflow). Releasing one never clears the other.
const NOT_ON_HOLD_SQL = `(COALESCE(metadata->>'legalHold', 'false') NOT IN ('true', 't', '1', 'yes') AND COALESCE(metadata->>'securityHold', 'false') NOT IN ('true', 't', '1', 'yes'))`;

function isOnLegalHold(metadata) {
  if (metadata == null) return false;
  let value = metadata;
  if (typeof metadata === 'string') {
    try {
      value = JSON.parse(metadata);
    } catch {
      return true; // unreadable metadata on a backup: do not allow destruction
    }
  }
  if (!value || typeof value !== 'object') return false;
  const held = (flag) => {
    if (flag === undefined || flag === null || flag === false) return false;
    if (flag === true) return true;
    return !['false', 'f', '0', 'no', ''].includes(String(flag).toLowerCase());
  };
  return held(value.legalHold) || held(value.securityHold);
}

class LegalHoldError extends Error {
  constructor() {
    super('Backup is under legal hold');
    this.code = 'LEGAL_HOLD';
    this.status = 423;
  }
}

function assertNotOnLegalHold(backup) {
  if (backup && isOnLegalHold(backup.metadata)) throw new LegalHoldError();
}

function legalHoldResponse(res) {
  return res.status(423).json({code: 'LEGAL_HOLD', error: 'This backup is on hold (legal or security) and cannot be deleted. Release the hold first.'});
}

module.exports = {LegalHoldError, NOT_ON_HOLD_SQL, assertNotOnLegalHold, isOnLegalHold, legalHoldResponse};
