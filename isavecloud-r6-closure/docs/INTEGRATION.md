# iSaveCloud R6 integration and certification checklist

This is a **fail-closed integration foundation**, NOT a production-complete attestation verifier.
It adapts the supplied NestJS/Prisma scaffold to the live Express/raw-pg architecture.

## Integrate
1. Review the live schema and migration runner. Run the additive SQL on a disposable PostgreSQL DB only. Never run it on production without approval.
2. Inject existing Express `requireUser`, `assertOwnership(userId,deviceId)`, and `pg` pool. Ensure `req.user.id` is server-authenticated.
3. Register `POST /device-agent/attestation/challenge` and `/enroll` via `createR6Router`.
4. Supply trusted platform verifier adapters. No adapter => enrollment fails closed. Never accept decoded claims from client.
5. For each agent route, mount `signedAgent` after authentication and **before** business handlers. Capture raw request body using Express JSON `verify(req,res,buf){req.rawBody=Buffer.from(buf)}` at the earliest parser, including empty bodies. Use the exact original path excluding query string for canonical signing.
6. On mobile, sign canonical request using a persistent device key; Android Keystore ECDSA P-256 DER signature / iOS Secure Enclave P-256 signing. Verify exact platform output encodings in integration tests.
7. Protect command issuance separately: owner step-up, device status, command idempotency, expiration, same-device restrictions, audit and acknowledgment. Signed agent status does not authorize owner actions.
8. For Play Integrity, use Google's trusted decode endpoint, validate requestHash/nonce, package, certificate digest, freshness, app/device verdict and policy; Play Integrity alone does NOT cryptographically attest an arbitrary app-generated key. Use Android Keystore key attestation (certificate chain, verified boot, challenge, public-key binding) if claiming hardware-backed key provenance.
9. For Apple App Attest, verify Apple certificate chain, nonce, RP/app ID hash, credential ID, public key, authenticator data, assertion signature and monotonically increasing counter; use platform key IDs rather than assuming PEM export.
10. Add key rotation, lost-device recovery, enrollment retry/idempotency, retention/cleanup, privacy policy, audit immutability, abuse limits and staff dispute review.

## Security blockers
- `providers.cjs` intentionally rejects absent verifiers. No production use until both verifiers are implemented and independently tested.
- SQL user/device identifiers are TEXT for compatibility; map to actual live primary keys and FK types after schema fingerprint. Add FKs then.
- `signedAgent` uses an atomic nonce insert but needs scheduled nonce retention/cleanup, request rate limits, and strict URL normalization across proxies.
- Enrollment verifier is invoked within a DB transaction; production integration should use a short-lived verified-evidence token or bounded external verifier timeout to avoid holding locks during remote calls.
- The current enrollment endpoint checks ownership but not fresh owner step-up or explicit re-enrollment recovery policy.
- Never use IMEI/MAC/serial as assumed stable cross-platform identity; reinstallation requires a recovery policy.
- The supplied Kotlin/Swift sources are references only; build, emulator and physical-device verification are outstanding.

## Required gates
- Android `gradlew assembleDebug` on clean checkout; emulator + physical device security scan, command pull and Lost Mode stop.
- iOS physical-device App Attest verification; simulator support policy explicit.
- PostgreSQL concurrent enrollment, challenge replay, signed request replay, wrong owner, revoked key and cross-tenant tests.
- Redis/device queue outage and retry tests; command delivery idempotency.
- Production schema fingerprint reviewed and sanitized; migration rehearsal and rollback plan.
- Clean `npm ci`, CI pipeline, capacity/RTO/RPO, independent security review.

## Local unit tests
`node --test apps/api/test/*.test.cjs`

## Release verdict
NO-GO. No production DB access, migration, push, merge, deployment or restart authorized.
