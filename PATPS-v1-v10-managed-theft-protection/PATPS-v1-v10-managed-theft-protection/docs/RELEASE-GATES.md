# PATPS v1–v10 release gates

## v1–v2 Enrollment
- [ ] Android fully managed Device Owner provisioning on clean devices.
- [ ] Apple ADE/supervision/MDM and real APNs tested.
- [ ] Hardware-backed asymmetric key enrollment and rotation.
- [ ] Server verifies enrollment, platform identity and capabilities.

## v3 Prevent Wipe
- [ ] Android `DISALLOW_FACTORY_RESET` verified on supported OS/OEM matrix.
- [ ] Apple restrictions profile installed and queried on supervised devices.
- [ ] Policy removal/loss of management detected.
- [ ] Signed policy receipt verified; UI reports limitations accurately.

## v4–v5 Authorization and recovery
- [ ] Fresh MFA/passkey challenge bound to exact action.
- [ ] Owner, target, same-device and typed-confirmation checks.
- [ ] RecoveryCase review recorded.
- [ ] Owner cancel/appeal path tested.

## v6–v7 Queue and audit
- [ ] PostgreSQL leases, retries, expiry, concurrency and idempotency tested.
- [ ] Duplicate delivery cannot duplicate execution.
- [ ] R7 append failure rolls back command creation.
- [ ] Signed receipt, nonce, digest, timestamp and state validated.

## v8 Remote Wipe
- [ ] Backup readiness verified against real backup subsystem.
- [ ] Wipe disabled by default; authorization cannot be bypassed.
- [ ] Physical lab-device wipe and post-erase receipt validated.
- [ ] Restore to replacement registered device tested.

## v9–v10 Closure
- [ ] Protection Center UI and accessibility tests pass.
- [ ] Android and Apple physical-device matrices complete.
- [ ] Penetration test, independent security review and privacy/legal review approved.
- [ ] Audit export, retention, incident response and key rotation approved.
- [ ] Release owner signs certification record.

Closure states: IMPLEMENTED → INTEGRATED → VALIDATED → CERTIFIED → PRODUCTION_ENABLED.
These are separate states, not one boolean.
