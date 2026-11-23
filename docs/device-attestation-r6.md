# Device attestation and signed device-agent requests (R6)

Status: **implemented and tested against synthetic evidence; not validated on real devices. Production remains NO-GO.**

## What it does
A phone proves it holds a hardware-backed signing key, then signs every device-agent request with it. The server accepts
commands' status, heartbeats and scan/Lost Mode reports only from a device that proves possession of that key.

1. **Challenge** – `POST /device-agent/attestation/challenge` (owner session, device ownership) returns a single-use challenge (5 min).
2. **Enroll** – `POST /device-agent/attestation/enroll` (owner step-up). Android generates a P-256 key in the TEE/StrongBox with the
   challenge as the attestation challenge. The server verifies the certificate chain to a **pinned** Google attestation root, that the
   leaf key is the enrolled key, the challenge, hardware-backed security level, verified boot + locked device, the app package and
   signing-certificate digest. Enrolling again rotates the key (the old key is revoked).
3. **Sign** – requests carry `x-r6-key-id`, `x-r6-device-id`, `x-r6-nonce`, `x-r6-timestamp`, `x-r6-signature` over
   `R6-V2 \n METHOD \n request-target(path+query) \n deviceId \n timestamp \n nonce \n sha256(raw body)`. Timestamp window 60 s; each nonce is single-use.
4. **Revoke** – `POST /device-agent/attestation/revoke` (owner step-up). Lost-device recovery = revoke, then enroll again.

Command reports are bound to the device the command was issued to: another device's key cannot report on it (`DEVICE_MISMATCH`).

## Enforcement (`R6_AGENT_SIGNING`)
| mode | behaviour |
|---|---|
| `off` | no enforcement (local development only) |
| `enrolled` (default) | a device with an active key **must** sign every request (no downgrade); unenrolled devices still pass |
| `required` | every device-agent request must come from an enrolled device — **set this before any production use** |

Guarded: everything under `/device-agent/*` and `/mobile/location/*`. Not guarded (own authentication): `/device-agent/commands/*`
and `/device-agent/policies/*` (HMAC proofs), the retired `command-status`/`lock-status` stubs, and `/device-agent/attestation/*`.

## Configuration (trust anchors are NOT bundled)
```
R6_ANDROID_ROOTS_PEM | R6_ANDROID_ROOTS_FILE   Google hardware-attestation root certificates (obtain from Google's published list)
R6_ANDROID_APP_ID                              default com.isavecloud.mobile
R6_ANDROID_CERT_DIGESTS                        hex SHA-256 of the release signing certificate(s) — set in production
R6_ANDROID_REQUIRE_STRONGBOX=true              optional
R6_PLAY_INTEGRITY_SA_FILE / _REQUIRED=true     optional second signal (server-side decode via Google); never replaces key attestation
R6_APPLE_ROOT_PEM | R6_APPLE_ROOT_FILE         Apple App Attestation Root CA
R6_IOS_APP_ID                                  TEAMID.bundle.id
R6_IOS_ALLOW_DEVELOPMENT=true                  development App Attest environment; ignored when NODE_ENV=production
```
A platform with no configured root cannot enroll (HTTP 503, fail closed). Revocation checking against Google's attestation status
list is supported through an injectable `isRevoked` hook but is **not wired to the network**.

## Database
`apps/api/db/migrations/20261123_r6_device_attestation.sql` — additive (`r6_device_keys`, `r6_challenges`, `r6_request_nonces`, `r6_audit`).
Rehearse on a disposable PostgreSQL database first. **Not applied anywhere; production migration needs explicit approval.**
Nonces and expired challenges are purged every 10 minutes by `startMaintenance()` (started by the server process).

## What is verified, and what is not
Verified by automated tests (`test/r6-attestation.unit.test.js`, `test/v84-device-attestation.integration.test.js`):
every rejection rule above, replay, tamper (body, query, method, device), stale timestamps, revoked/rotated keys, wrong owner,
missing step-up, no-downgrade, fail-closed with no trust anchor — using **synthetic** chains built from throw-away roots.

**Not verified:**
- Real Google/Apple evidence has never been checked; the ASN.1 parsing and the App Attest assertion hashing follow the vendor
  documents but need confirmation with real device output and the real roots.
- **Android build:** the Kotlin in `devicecontrol/` (security scanner, Lost Mode stop, Keystore key generation and signing) compiles
  stand-alone with the Kotlin compiler against `android-34` and React Native 0.86.3 (deprecation warnings only). The full
  `gradlew assembleDebug` has **not** been run: this machine lacks the `android-36` platform the project targets and the Gradle
  daemon exited during configuration. Nothing has run on an emulator or a physical phone (scan, command pull, Lost Mode stop,
  key enrollment and signing are all unexercised on a device).
- **iOS client is not implemented.** The server side (App Attest attestation + assertion counters) exists; there is no iOS native code.
- Play Integrity decode has never run against Google.
- Not implemented: request rate limits on the attestation endpoints, retention/privacy policy text, staff review UI, independent security review.
- Behind a proxy that rewrites the request path, the signed request target will not match; the signing target must equal `req.originalUrl`.
