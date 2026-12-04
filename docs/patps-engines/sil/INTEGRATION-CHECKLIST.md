# Integration checklist

- [ ] Verify actual repository layout and TypeScript module conventions.
- [ ] Verify database column types and naming before applying migration.
- [ ] Use existing authentication middleware; never trust user IDs from request bodies.
- [ ] Connect `verifyR6R7Authorization` to the authoritative recovery service.
- [ ] Connect step-up MFA/passkey verification to the existing identity service.
- [ ] Connect managed enrollment and fresh device attestation.
- [ ] Connect KMS/HSM signing and verification; no private key in app env or DB.
- [ ] Ensure signing service only signs policy-approved canonical payloads.
- [ ] Connect independent immutable audit storage/checkpointing.
- [ ] Enforce separate admin approver and operator identities.
- [ ] Configure service identities with individual scopes and rotated credentials.
- [ ] Add transaction/outbox integration with existing command queue.
- [ ] Implement receipt endpoint and platform-specific signature validation.
- [ ] Add rate limits, alerting, metrics and incident runbooks.
- [ ] Test tenant isolation and object-level authorization.
- [ ] Test database, Redis, KMS, audit and attestation outages.
- [ ] Run Android, Apple, Windows and Linux physical-device validation as applicable.
- [ ] Keep remote wipe disabled until all release gates are signed off.
