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

## Agent identity and authentication (decided and implemented on the server)

1. **Package name.** The agent stays a separate app (`com.isavecloud.agent`). The server holds an operator-managed registry (`r6_agent_applications`): package name plus exact signing-certificate SHA-256 digests, active or revoked. There is no endpoint that registers an application. An agent key is accepted only if the attestation names exactly one package, that package is registered and active, the challenge matches, and every attested signing digest is registered. Arbitrary package names are never accepted. The original app keeps its single-package check (`R6_ANDROID_APP_ID`) unchanged.
2. **No owner token in the agent.** The signed-in owner (recent authentication) calls `POST /device-agent/enrollment/authorize` for one of their devices and one registered application; the server returns a 10-minute single-use code that is also the attestation challenge. The agent generates its Keystore key with that challenge and calls `POST /device-agent/enrollment/enroll` with no account token. The owner is the one who issued the authorization; the request cannot name one. Afterwards the lock routes (`/r7/agent/commands/pull`, `/ack`, `/result`) accept a request with no `Authorization` header if it is signed by the device's registered key, the key's application is still active, and the owner on the device record matches the key. Revoking the application revokes its keys at once. Requests that do carry an owner session keep the earlier session-plus-key check.

Tests: `apps/api/test/r6-agent-applications.integration.test.js` (15 tests, real PostgreSQL, real verifier and signature check) covers an unapproved package, a wrong certificate, a wrong device, a revoked key, a revoked application, an unauthorized owner, a spent or expired authorization, replay, and a transferred device. The attestation evidence in these tests is synthetic. Real Google attestation from the agent app has not been run.

## Enrollment screen (Android)

`EnrollmentActivity` takes the device ID and the owner-issued code (43 characters, single-use, 10 minutes) and the server address. It never asks for or sends the owner's password or login token: the request has no `Authorization` header and no owner id. `EnrollmentClient` creates the Keystore key with the code as the attestation challenge, refuses to send anything if the key is not in secure hardware, posts the real attestation chain to `POST /device-agent/enrollment/enroll`, and records the device as enrolled only after the server answers 201 with a key id. Stored state is non-secret metadata only; the private key stays in the Keystore and the code is never stored. Each attempt uses its own key alias, so a failed attempt cannot delete the key of an earlier enrollment.

Behavior the owner is told about:
- A failed attempt may use up the code. A new code is needed after any refusal that reached the server, and after a dropped connection (the server may have enrolled while the answer was lost; the owner should revoke any key shown for the device and issue a new code).
- Refused locally (bad code format, bad server address, no hardware-backed key) and rate-limited attempts leave the code unused.

Results so far: 10 JVM tests for the client (malformed code, server refusals, software-only key, network interruption, bad success response, failed re-enrollment keeps the old key, rotation, no owner token). On the emulator, the instrumentation test with the real Keystore reported that the emulator cannot keep the key in secure hardware, and the client sent nothing. The path that sends a real chain has therefore not run on any device yet. The live test against a running server is written and skipped unless `agentBaseUrl`, `agentDeviceId` and `agentAuthCode` are supplied.

## Known windows and limits

- **Code race.** Consumption is one atomic update; a PostgreSQL test sends eight simultaneous enrollments with one code and proves exactly one succeeds and one key exists.
- **Application revocation.** Every device-only request re-checks the key and its application, and revoking an application revokes its keys in the same statement. A request that already passed those checks when the revocation committed can still finish, including a command pull or acknowledgement. Revocation is not instantaneous cancellation of requests in flight.

## Test-safety rule

`connectedDebugAndroidTest` now refuses to run unless `ANDROID_SERIAL` names one device, prints the model and whether it is an emulator, and refuses a physical device unless `-PallowPhysicalDevice=true`. Without it Gradle runs on every attached device, which once included a physical phone.
