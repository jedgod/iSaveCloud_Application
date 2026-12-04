'use strict';
function missing(name) {
  return async () => {
    const e = new Error(`PATPS adapter is not configured: ${name}`);
    e.code = 'PATPS_ADAPTER_NOT_CONFIGURED';
    throw e;
  };
}
module.exports = {
  verifyRecentStepUp: missing('verifyRecentStepUp'),
  verifyR7AuditAppend: missing('verifyR7AuditAppend'),
  verifyRecoveryReview: missing('verifyRecoveryReview'),
  verifyBackupReadiness: missing('verifyBackupReadiness'),
  verifyManagementAttestation: missing('verifyManagementAttestation'),
  verifyDeviceReceipt: missing('verifyDeviceReceipt')
};
