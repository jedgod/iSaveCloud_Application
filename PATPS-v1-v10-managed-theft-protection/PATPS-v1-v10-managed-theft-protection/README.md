# iSaveCloud PATPS v1.0–v10.0 — Managed Theft Protection

Additive implementation package for `jedgod/iSaveCloud_Application`.

**Status:** integration package, not production-certified. The repository's real MFA/passkey,
R7 audit, RecoveryCase, backup, Android Enterprise, and Apple MDM/APNs adapters must be
connected and physically validated before enabling destructive actions.

## Releases
- v1.0 management enrollment registry
- v2.0 server-verified enrollment and capability attestation
- v3.0 Prevent Wipe policy and signed receipt
- v4.0 high-risk step-up authorization
- v5.0 theft/recovery review
- v6.0 durable queue, lease, retry, expiry, idempotency
- v7.0 R7 audit and signed device receipts
- v8.0 Remote Wipe workflow and backup preflight
- v9.0 Protection Center UI and native platform contracts
- v10.0 tests, operations, certification and closure gates

## Integration
1. Create `feature/isavecloud-patps-v1-v10` from the reviewed latest `main`.
2. Copy the package's `apps/api`, `apps/web`, `apps/mobile`, and `docs` folders.
3. Review `docs/INTEGRATION.md`; connect real repository adapters.
4. Apply SQL to a scratch database and validate schema/migration history.
5. Run tests and complete `docs/RELEASE-GATES.md`.
6. Keep `PATPS_REMOTE_WIPE_ENABLED=false` until certification.

No wipe is complete until the server verifies a signed OS completion receipt.
Queued, delivered, acknowledged, or running are not success. Prevent Wipe is a
platform-specific restriction, not an absolute guarantee against every reset path.
