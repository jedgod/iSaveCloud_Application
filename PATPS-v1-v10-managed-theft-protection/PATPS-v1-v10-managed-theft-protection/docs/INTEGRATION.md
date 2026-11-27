# Integration contracts

Repository conventions inspected: Express/CommonJS, PostgreSQL `pg`, `requireAuth`,
`req.auth.userId`, `devices.id`, `devices."userId"`, `devices.trust_status`,
`device_commands`, RecoveryCase, and an existing format-protection route.

This package is additive. Avoid duplicate route paths and do not overwrite existing
format-protection or secure-command code without a reviewed merge.

`apps/api/src/patps/adapters.js` fails closed until connected to:
- `verifyRecentStepUp`: real fresh MFA/passkey, bound to user, session, device and purpose.
- `verifyR7AuditAppend`: append to existing R7 hash chain inside the same DB transaction.
- `verifyRecoveryReview`: verified theft/recovery case and independent review.
- `verifyBackupReadiness`: real completed, recoverable encrypted backup.
- `verifyManagementAttestation`: server-side Android key attestation or Apple MDM enrollment.
- `verifyDeviceReceipt`: asymmetric signature and OS result verification.

Do not implement adapters using request-body booleans. Do not trust browser user IDs,
device capability claims, or a shared HMAC as proof of management enrollment.

Remote Wipe remains disabled by default. The same-device rule must be connected to the
real trusted initiating-device/session context before production; this package does not
infer that context from an untrusted request field.
