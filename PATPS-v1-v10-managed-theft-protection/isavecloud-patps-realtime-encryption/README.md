# iSaveCloud PATPS — Real-Time Endpoint Protection & Device/File Encryption

This is an additive implementation package for the iSaveCloud application. It contains:
- Endpoint security-event ingestion and a deterministic first-pass risk engine.
- Ransomware-like behavior and endpoint-integrity event rules.
- Device encryption posture ingestion and policy evaluation.
- AES-256-GCM file encryption with envelope-key wrapping through a KMS adapter.
- Read-only native disk-encryption posture collectors for Windows, macOS and Linux.
- PostgreSQL migration, API routes, tests, integration and release documentation.

## Critical scope statement
This is not a complete cross-platform EDR agent or an MDM product. Real-time endpoint monitoring
requires signed, least-privilege native agents or platform EDR/MDM integrations. Android and
Apple mobile endpoints require platform-specific managed-device capabilities and privacy
permissions. Full-disk encryption is performed by native OS facilities; this package verifies
posture and reports evidence rather than implementing disk encryption itself.

The package does not silently scan personal files, upload file contents, kill processes, quarantine
files, or run remote shell commands. Those require separately reviewed, explicit policies and
platform-specific agents. The included file encryption API encrypts application-managed files
before upload/storage.

## Requirements
- Node.js 20+
- TypeScript 5+
- PostgreSQL 14+
- Express 4/5
- Approved KMS/HSM adapter for wrapping/unwrapping data-encryption keys
- Authenticated device identity and tenant-bound authorization from the host application

## Integrate
1. Inspect the actual iSaveCloud repository structure and schema. Do not apply migration blindly.
2. Mount `src/rep/router.ts` and `src/dfe/router.ts` behind existing authentication middleware.
3. Bind adapters to real device identity, management enrollment, step-up authentication, KMS and R6/R7.
4. Deploy native agents only through signed releases and authorized enrollment.
5. Configure disk posture collectors as read-only; native encryption must be enabled through approved MDM/OS policy.
6. Run tests, tenant-isolation tests, load tests, failure injection and physical-device validation.
7. Keep automated remediation and destructive operations disabled until separate approval and certification.

## Fail-closed behavior
Unknown device identity, stale attestation, missing KMS, invalid evidence, unavailable policy,
or failed audit append must not be interpreted as a healthy endpoint or successful encryption.
