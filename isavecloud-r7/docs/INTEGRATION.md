# iSaveCloud R7 integration and release gates

This is an integration reference, NOT a certified production implementation. It intentionally refuses to work without existing R6 and authentication services.

## Placement

Merge reviewed modules into `apps/api` in an isolated worktree. The SQL uses a separate `r7` schema and assumes existing UUID owner/device IDs; map to actual types after comparing schema fingerprints. Do not introduce a second user or billing database.

## Mandatory adapters

- `requireUser(req,res,next)`: existing authenticated session with `req.user.id`, suspended/deleted state, and server-verified `currentDeviceId`.
- `requireSignedAgent(req,res,next)`: existing R6 platform-attested key validation, device binding, canonical request signature, single-use nonce, timestamp freshness, and revocation. Set `req.verifiedDevice={deviceId,keyId}` only on success. MUST NOT trust a user token or client-supplied `installationId` alone.
- `requireStepUp(req,res,next)`: server-side MFA step-up with fresh authenticator verification and replay prevention. Set `req.stepUp={verifiedAt,method}`.
- `rateLimit`: distributed rate limiting middleware (Redis or equivalent).
- Register `createR7Router` only after the actual adapters are supplied, e.g. `app.use('/api/r7', createR7Router({pool,requireUser,requireSignedAgent,requireStepUp,rateLimit}))`.

## Security caveats

- `req.user.currentDeviceId` must be a SERVER-verified bound session device ID; otherwise fail closed for same-device actions. Never infer it from a request body.
- `r7.device_trust` must be provisioned by the verified R6 enrollment service, not by a public R7 API. Only R6 may transition to verified, rotate keys, or revoke.
- Agent acknowledgments are cryptographically authenticated only if the R6 middleware verifies the entire request including `receiptHash` and command ID. An ACK does not prove the OS executed the action; include platform-specific execution evidence and verified receipt policies.
- `LOCK_DEVICE` and `ENABLE_LOST_MODE` are platform-limited; ordinary third-party mobile apps cannot silently exercise all system device-admin privileges. Enforce OS capability checks and user consent.
- Device telemetry is untrusted even if submitted by an attested app. Treat risk reports as signals, not ground truth.
- Database audit hash chain is tamper-evident only if protected against privileged rewrites and anchored to an independent signed checkpoint. Add DB append-only grants/triggers and KMS-signed checkpoint export.
- The included SQL does not automatically implement object-store WORM, encrypted evidence, immutable storage, legal holds, retention enforcement, staff review, malware scanning, or notifications. Wire existing services and certify them.
- Production secrets, Play Integrity/App Attest production keys, and operational monitoring are NOT included.

## R7.1-R7.10 coverage

1. Trust: R6-backed trust records and policy gates.
2. Risk: deterministic weighted signals; ML inference is intentionally NOT used for authorization.
3. Command gateway: idempotent queue, leased pull, device-signed acknowledgment.
4. Theft response: incident and alerts schema; orchestration workflows still require integration.
5. Evidence vault: metadata and hash chain; storage and KMS integration required.
6. AI security: no external AI; add internally hosted model only after calibration and human review.
7. Continuity: disputes schema; full recovery and key rotation require R6 workflows.
8. SOC: alerts schema; admin UI and authorization not included.
9. Privacy: classification and retention fields; enforcement and consent UI not included.
10. Certification: tests and release checklist below.

## Release gates

- Clean npm ci and complete API/web/mobile regression.
- R6 Play Integrity/App Attest, hardware key binding, replay and revocation verified on physical devices.
- End-to-end authenticated commands, cross-tenant/owner isolation, step-up, duplicate requests, lease crashes, offline delivery, device revocation, and compromised client tests.
- OS-specific lost-mode behavior tested with permissions, no false guarantees of wipe prevention.
- Disposable-DB migrations, rollbacks, controlled load, Redis outage, database outage and RTO/RPO rehearsal.
- Production schema drift reviewed with sanitized read-only fingerprint.
- Threat model, independent security review, penetration test, privacy review and incident-response drill.
- CI passes on clean runners, signed builds, secret scan, dependency audit, SBOM, artifact provenance.
- Staging deployment and manual production approval. No push, merge, production migration, or deployment implied.
