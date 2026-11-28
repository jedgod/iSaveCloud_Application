# iSaveCloud Security Isolation Layer (SIL)

Additive security foundation for PATPS. Designed to reduce blast radius when one device,
account, administrator session, service, or cloud component is compromised.

## Included
- Fail-closed policy gate for sensitive operations.
- Signed, short-lived, device-bound command envelopes.
- Replay/idempotency protection contract.
- Service-to-service identity and capability scopes.
- Separation-of-duties approval policy for destructive actions.
- Append-only hash-chained audit events.
- PostgreSQL migration and tests.

## Important integration boundary
This package is an integration foundation, not a claim of production completion.
The host application must supply trusted implementations for identity verification,
R6/R7 recovery authorization, MFA/step-up, device attestation, key management,
transactional audit append, and platform command delivery.

Do not enable remote wipe by setting a flag alone. The production adapter must prove
managed enrollment, current owner authorization, same-device/session requirements,
verified recoverable backup, signed platform receipt handling, and R6/R7 approval.

## Requirements
- Node.js 20+
- TypeScript 5+
- PostgreSQL 14+
- `pg` and `jose` packages (or equivalent approved implementations)

## Integration
1. Apply the migration only after checking actual `devices.id`, user ID, and command schema types.
2. Mount `src/sil/router.ts` behind the application's authenticated API middleware.
3. Bind adapters to the real auth, R6/R7, KMS/HSM, device-attestation and audit systems.
4. Give each worker/service a distinct identity and least-privilege capability set.
5. Run unit, integration, fault-injection and physical-device tests.
6. Keep destructive operations disabled until certification gates pass.

The module intentionally contains no default allow policy and no development bypass.
