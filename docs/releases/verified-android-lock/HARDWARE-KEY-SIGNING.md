# Hardware-key request signing (R6) for the Android agent

Status: **signer implemented and verified against the real R6 verification code. Hardware backing is not yet demonstrated on any device.**

## The protocol (taken from the server, not invented)

Sources: `apps/api/src/r6/crypto.cjs`, `path.cjs`, `router.cjs`, `androidKeyAttestation.cjs`, and the existing client in
`apps/mobile/iSaveCloudApp/src/security/deviceKey.ts` and `.../devicecontrol/DeviceControlModule.kt`.

- Key: P-256 in the Android Keystore, SHA-256 with ECDSA, created with the server's single-use challenge as the attestation challenge.
- Signed message, joined with `\n`: `R6-V2`, upper-cased method, request target (path and query as the server receives it), device id,
  timestamp (epoch ms), nonce, hex SHA-256 of the exact body bytes.
- Headers: `x-r6-key-id` (the server-issued key id), `x-r6-device-id`, `x-r6-nonce` (1 to 128 chars; the agent sends 12 random bytes as hex),
  `x-r6-timestamp` (within 60 s of the server clock), `x-r6-signature` (base64url, no padding, DER ECDSA, 8 to 80 bytes).
- Enrollment body: `{platform:"android", deviceId, challenge, publicKeyPem, evidence}` where `evidence` is the JSON string `{"chain":[base64 DER, ...]}`.

## What was built (`apps/device-agent/android/app/src/main/kotlin/com/isavecloud/agent/r6/`)

| File | Role |
| --- | --- |
| `R6Canonical.kt` | The canonical message. |
| `DeviceRequestSigner.kt` | `DeviceRequestSigner`, `SigningKey`, `SignedRequest` (adjusted to the real R6 fields). |
| `R6RequestSigner.kt` | Signs; refuses before signing what the server would refuse (timestamp outside the window, bad nonce, ambiguous target). |
| `KeystoreDeviceKey.kt` | Keystore key creation (StrongBox first, then the TEE, as the existing client does), signing through the Keystore, and a report of where the key lives. Hardware backing and StrongBox are reported separately and never assumed. |
| `R6Enrollment.kt` | The enrollment body. |
| `R6SignedAgentApi.kt` | Signed HTTP transport. Signs and sends the same bytes, never follows redirects, sends the owner session token. |

The private key is never read: the code only asks the Keystore to sign, and the instrumentation test confirms the key has no encoded form.

## Verification

| Check | Result |
| --- | --- |
| Canonical message equals the server's, on 5 shared vectors (`apps/device-agent/test-vectors/r6-v2-canonical.json`, generated from the server code; the server test fails if the format changes without them) | Passed on both sides |
| Signatures made by the Android signer are accepted by the real server `canonical()` and `verifyP256()` (`apps/api/test/r6-android-signer.cross.unit.test.js`) | Passed |
| Server refuses changed body, target, method, device, nonce, timestamp; another key; truncated or corrupted signature; a P-384 key | Passed |
| Android refuses an expired or future timestamp, empty or oversized nonce, and ambiguous targets before signing | Passed (10 JVM tests) |
| Nonces are unique and well formed (500 requests) | Passed |
| Keystore key generation, signing, verification, non-exportable private key, consistent protection report | Passed on the Android 16 emulator (4 instrumentation tests) |
| Protection report on the emulator | `SOFTWARE`, not in secure hardware, no StrongBox. The emulator says so; it does not claim otherwise. |
| Server HTTP behaviour: replay, stale timestamp, rotation, revocation, no downgrade | Covered by the existing `v84-device-attestation.integration.test.js` (28 of 29 pass; the one failure is a test that expects no trust anchor, and this machine's `.env` configures `R6_ANDROID_ROOTS_FILE`) |

## Not verified

- **Hardware-backed key.** Only a physical device can show a TEE or StrongBox key and a real attestation chain. Not run.
- **Real attestation.** Google's roots, a real chain, and the server's acceptance of a real chain from this app have never been exercised.
- **Signed requests over HTTP from the Android code to a running server.** The cross-check verifies the signatures with the server's verification functions, not through the HTTP stack.

## Two integration facts to decide before enrollment can work

1. **Package name.** The server verifies the attested package against `R6_ANDROID_APP_ID` (default `com.isavecloud.mobile`) and accepts exactly one package. The agent is `com.isavecloud.agent`, so its enrollment will be refused with `ATTESTATION_WRONG_APP`. Either the server must allow a list of packages and signing-certificate digests (a change to R6 verification that needs review), or the lock path must run inside the existing mobile app, which already holds an enrolled key.
2. **Owner session.** R7 agent routes require the signed device and the owner's session (the key is bound to its owner). The agent needs a way to hold an owner access token; `AuthTokenProvider` is the seam. Enrollment also needs the owner's step-up.

## Test-safety rule

`connectedDebugAndroidTest` now refuses to run unless `ANDROID_SERIAL` names one device, prints the model and whether it is an emulator, and refuses a physical device unless `-PallowPhysicalDevice=true`. Without it Gradle runs on every attached device, which once included a physical phone.
