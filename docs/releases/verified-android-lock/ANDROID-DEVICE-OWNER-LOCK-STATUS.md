# Web-initiated remote lock (agent-reported Device Owner): status

Branch `feature/r7-android-lock-delivery`. Last updated 2026-12-05.

## Release status

| Item | Status |
| --- | --- |
| Code implementation | Completed |
| API and push tests | Passed (reported below) |
| Android unit tests and APK build | Passed: 65 tests (reported below) |
| Local physical-device native lock (no server) | Passed, 2026-12-03 (Gate 4b, `DEVICE-TEST-REPORT.md`) |
| Remote emulator workflow (owner request → R7 → FCM → agent → lock → verified evidence) | Passed, 2026-12-05, software attestation (emulator), after two agent fixes found by the run (section 2) |
| Remote physical-device workflow | Passed, 2026-12-05, LG LM-X320 (Android 10), real hardware attestation, debug-signed agent, after one server fix found by the run (section 3) |
| Production release | Not approved |

Next steps: a run with the web Protection Center page itself (sections 2 and 3 drove the same owner routes from a script); a release-signed build; screen-off and Doze on a physical phone.

This page keeps three things apart that are easy to blur: what the **code** does and how it is tested, what has run on an **emulator**, and what has run on a **physical device**. A passing code milestone is not device certification, and a local `lockNow()` test is not a test of the remote path.

## Terminology

**Agent-reported Device Owner.** The server lets iSaveCloud's own agent carry out a lock (`ANDROID_DEVICE_OWNER_LOCK`) only when the agent has recently reported, in a request signed with its hardware-attested R6 key from an approved agent application, that Android returns `DEVICE_OWNER` and the admin is active. This is the agent's own observation of Android. It is not an attestation from Google or from an enterprise management provider: Android key attestation does not carry the Device Owner flag. Code, messages and docs use "agent-reported Device Owner", not "verified Device Owner". "Verified" is used only for the server's verdict on a lock's signed evidence.

`LOCK_DEVICE` and Lost Mode stay with Tenant MDM.

## 1. Code milestone

Delivery path: R7 command queue → durable wake-up outbox → FCM data-only wake-up → agent background pull → journal → `lockNow()` → signed acknowledgment → signed evidence → server verdict → live status on the protection page.

Commits: `8efda53` (server), `46391c2` (Android agent), `713477c` (web status), followed by the late-report hardening commit that adds this page.

### Late-report rules

| # | Rule | How the code enforces it |
| --- | --- | --- |
| 1 | The acknowledgment and the result reference the exact command, device, key and application | Every request is signed by the device's R6 key from an approved application. The receipt hash names the command and the outcome. At pull the server records the key the lock was delivered to (`delivered_key_id`), and hands an agent lock only to the device's current trusted key. Acknowledgment and result must be signed by that same key, which must still be the device's current, active key. After a key rotation, a lock that was already delivered can be acknowledged by neither the old key nor the new one. |
| 2 | The command was collected before its expiry | `pull` delivers only commands with `expires_at > now()`. An uncollected command expires and shows "did not collect". |
| 3 | The evidence was observed after the command was issued, after it was collected, and around execution | The evidence is refused as not verified if it was observed before `created_at`, before `leased_at` (collection), more than 30 s before the acknowledgment, more than 2 minutes after it, or with a time in the future. |
| 4 | The evidence is bound to the command's unique challenge | Each agent lock carries a random 256-bit `nonce`, given only to the device (never to the browser). The agent writes the command id and the nonce into the evidence before journaling it, so every resend carries the same bound evidence. The server refuses (`EVIDENCE_NOT_BOUND`, nothing recorded) evidence that does not name the command or echo the nonce. |
| 5 | Duplicate reports are idempotent; conflicting ones are refused | The same receipt and the same evidence return the stored answer; a different receipt or different evidence gets `RECEIPT_CONFLICT` or `RESULT_CONFLICT`. |
| 6 | Revoked keys, transferred devices and cancelled commands cannot produce a new success | Before an acknowledgment or a result is accepted, the server checks: the device trust is still verified, the trust owner is still the command's owner (`OWNER_CHANGED`), and the key is the delivered, current, active one (`DEVICE_KEY_MISMATCH`). A cancelled command can be neither acknowledged nor given a result. |
| 7 | A late report cannot turn an expired or cancelled command into a success | Acknowledgment is accepted only for a collected command, within 24 hours of collection. The result is accepted only after the acknowledgment, and is judged not verified when it arrives more than 24 hours after the acknowledgment. |

Command expiry (rule 2), report acceptance (rule 7) and evidence freshness (rule 3) are three separate checks with separate windows.

### Automated tests (2026-12-04)

| Suite | Result |
| --- | --- |
| `apps/api/test/r7-android-lock-delivery.integration.test.js` (real R7 routes, throwaway PostgreSQL; R6 signing and Firebase faked) | 31 passed |
| All eight `apps/api/test/r7-*` suites | 108 passed, 0 failed |
| Android JVM unit tests (`:app:testDebugUnitTest`) | 58 passed. `:app:assembleDebug` built with Firebase. 2026-12-05, after the fixes in section 2: 65 passed, 0 failed. |

The three R7 suites that still queued `LOCK_DEVICE` through R7 (`r7-command-results`, `r7-command-results-migration`, `r7-theft-lock-progression`) now cover each provider. `ANDROID_DEVICE_OWNER_LOCK` carries the evidence, duplicate, conflict, append-only and audit checks. `LOCK_DEVICE` is asserted to be refused by R7 at every route, including rows written before Tenant MDM took over locks. A theft automation is asserted to fail with `MDM_DELEGATION_REQUIRED` and queue nothing, because automated locks are paused.

Still failing for the same reason, and already failing at the branch base: `user-automation-device-lock` (8), `v85-zero-trust` (4) and `r6-agent-applications` (2). The last two run only with `RUN_DB_TESTS=1`. All three still expect R7 to queue or deliver `LOCK_DEVICE` or Lost Mode. They have not been changed yet.

### Database

Migration `apps/api/db/migrations/20261210_r7_android_lock_delivery.sql` has been applied only to throwaway test databases. **It has not been applied to any shared or production database.** Applying it needs a verified backup and approval. This branch is not merged into the release branch.

## 2. Emulator results: remote lock

**Passed on 2026-12-05, with software attestation (emulator).** Every step from the owner's request to the owner's "confirmed" status ran on the real routes, with the real FCM project, against the separate disposable test database. Two agent defects found by the run were fixed and the affected steps were run again. This is not a release or physical-device result.

### Set-up

| Item | Value |
| --- | --- |
| Emulator | AVD `Medium_Phone`, `sdk_gphone64_x86_64` with Google Play, Android 16 (API 36), headless, 2 GB RAM, on a host with about 2 GB free |
| Agent | Debug-signed, built with `-PemulatorTestAttestation=true`; Device Owner; secure PIN set; no accounts |
| Server | A second API on port 4112, `scripts/remote-test/start-api.cjs`, on database `isavecloud_remote_test` only (its own role, JWT secret and MFA key; the shared `isavecloud` database was proven unreachable from it). Same Firebase project. |
| Attestation | Emulator keys are software keys whose chain ends in Google's test root "Droid Unregistered Device CA" (O=Google Test LLC). The server accepts that root only in a test mode that needs `R6_ANDROID_EMULATOR_TEST=true`, a non-production environment and a database named `*_remote_test`, and records the key as `emulator-test:`. The agent sends a software key only in a debug build made for this test, and only on an emulator. |
| Owner | A test account registered through the real routes, email verified, TOTP MFA; driven by `scripts/remote-test/owner.cjs` against the same routes the Protection Center page calls |
| Device's route to the API | `http://10.0.2.2:4112` (the emulator's address for the host) |

### Results (times UTC)

| # | Step | Result |
| --- | --- | --- |
| 1 | Owner authentication and MFA | Passed: password, then TOTP; each lock request was made within the 5-minute step-up window |
| 2 | Device eligibility and current key | Passed: enrollment through the agent's form; trust `verified` on the new key; a signed management report (`DEVICE_OWNER`, admin active, device secure, API 36) from that key; server decision `android_device_owner_agent`; FCM token registered |
| 3 | Command creation and durable outbox | Passed: `202 QUEUED`, provider `android_device_owner_agent`, 5-minute expiry |
| 4 | FCM wake-up | Passed: outbox sent the wake-up within 1 s (1 attempt) every time |
| 5 | Signed R6 command retrieval | Passed: delivered 3–20 s after queueing, to the current key (`delivered_key_id`) |
| 6 | Native `lockNow()` | Passed: Android reported `deviceLocked=1` and the keyguard was showing (checked from the host) |
| 7 | Signed evidence | Passed: acknowledgment and result signed by the delivered key, bound to the command id and nonce |
| 8 | Server-side verification | Passed after fix 1 (below): outcome `verified` |
| 9 | Owner's confirmation | Passed: owner status `execution_confirmed` (run 2: queued 01:08:27, delivered 01:08:50, acknowledged 01:08:56, verified 01:08:57) |
| 10a | Duplicate delivery | Passed: the same request twice (same `Idempotency-Key`) made one command; replaying it after confirmation returned the same confirmed command and did not lock again; a forced second signed pull handled 0 commands, the device stayed unlocked, one result recorded |
| 10b | Offline recovery | Passed: queued with the emulator in airplane mode; after 45 s still `delivery_pending`, not locked; reconnected 01:31:23, delivered 01:31:32, confirmed 01:31:39 |
| 10c | Expiry | Passed: queued offline; at expiry the status became `expired` with `DEVICE_DID_NOT_COLLECT`; after reconnecting, the device received the wake-up but the server handed out nothing; never collected, no result, device stayed unlocked |
| 10d | Key rotation | Passed after fix 2 (below): the owner's code was issued as `rotate`; the old key became `revoked (rotated)`; trust moved to the new key; the management report followed it; the next lock was delivered to and verified with the new key only |
| 10e | Revocation | Passed: the owner revoked the device key (`owner_revoked`) and trust became `revoked`; enrolling again restored trust on the new key only |

### Failures found by the run, and fixes

1. **A real lock was reported as not locked (run 1, 2026-12-05 00:55).** The agent waited 2.5 s for Android to report the lock. On the slow emulator `lockNow()` ran at 00:55:09.97, the agent gave up at 00:55:12.63, and the keyguard was shown at 00:55:13.16. The server correctly answered `EVIDENCE_NOT_VERIFIED` ("Android did not report the device as locked after the command"), so the owner saw "failed" for a lock that happened. **Fix:** the agent waits up to 10 s, ending as soon as Android reports the lock (`DeviceProtectionController.awaitLocked`, tests in `LockSettleTest`). A lock Android never reports is still not claimed.
2. **After a key rotation, locks were refused for up to six hours.** The agent re-sends its management report only when the report changes, and its change check ignored the signing key. After rotation the server, which binds the report to the key that signed it, refused locks with `DEVICE_OWNER_STATE_UNKNOWN` and sent them to Tenant MDM (fail closed). **Fix:** the change check includes the key id (`AgentSync`, test `aKeyRotationSendsTheManagementReportAgainUnderTheNewKey`). With the fixed build the report followed the new key within about a minute.
3. **Enrollment could leave a key on the server that the phone does not have.** One enrollment took about 14 s on the server, close to the agent's 15 s timeout; the agent gave up while the server committed. The owner revoked the stray key (step 10e). **Fix:** enrollment requests wait up to 30 s; other agent requests keep 15 s.

### Not covered by this run

- The web Protection Center page itself: the owner side was driven by a script against the same routes. A run that clicks the page is still needed.
- Hardware-backed keys, StrongBox and Google's production attestation roots: the emulator only has software keys.
- Screen off and Doze on a real phone (section 3).
- A command already delivered to a key that is then rotated: covered by the API integration tests (rule 1), not by this run.

Earlier, separate work: the local native lock (the agent calling `lockNow()` as Device Owner, checked from the host) passed on an emulator. See `EMULATOR-NATIVE-LOCK-REPORT.md`.

## 3. Physical-device results: remote lock

**Passed on 2026-12-05, LG LM-X320, Android 10 (API 29), real hardware key attestation.** No emulator allowance: the chain ended in Google's pinned production root and the key was recorded under its real certificate serial. One server defect found by the run was fixed first (below).

### Set-up

| Item | Value |
| --- | --- |
| Phone | LG LM-X320, Android 10, no accounts, agent provisioned as Device Owner (earlier work, `DEVICE-TEST-REPORT.md`) |
| Agent | The same debug-signed build as section 2 (its emulator switch has no effect on a physical phone). Key protection shown by the app: `UNKNOWN_SECURE` |
| Server | The same disposable test API and database as section 2; the phone has its own test owner (the first owner's free plan allows one device) |
| Phone's route to the API | First runs: `adb reverse tcp:4112` over USB. Later run: Wi-Fi only (below). The FCM wake-up always travelled over the phone's own network through Google. |
| For the run only | A test PIN (the phone normally has none) and "stay awake while on USB", so the 30-second screen timeout could not lock the phone by itself. Both were removed afterwards. |

### Results (times UTC)

| Step | Result |
| --- | --- |
| Enrollment | Passed after the fix below: key `0b913f68…` active; trust `verified`; signed management report `DEVICE_OWNER`, admin active, device secure, API 29, from that key; FCM token registered |
| Remote lock, online | Passed: queued 02:48:15.0; delivered 02:48:15.3, acknowledged 02:48:15.9, verified 02:48:16.0; owner status `execution_confirmed`; host check `deviceLocked=1`; outcome `verified` with the delivered key |
| Offline, then online | Passed: Wi-Fi and mobile data off, lock queued 02:49:29; after 45 s still `delivery_pending` and the phone unlocked; network back 02:50:28; delivered 02:50:29.7, confirmed 02:50:30.2; phone locked |

### Remote lock over Wi-Fi (no USB link to the server)

Run the same day at the owner's request, with the phone's only route to the server being Wi-Fi: no `adb reverse`, mobile data off, server address `http://10.0.0.176:4112` (the host's LAN address). USB was used only to tap the screen and to read Android's lock state from the host.

| Step | Result |
| --- | --- |
| Re-enrollment over Wi-Fi (key rotation) | Passed: new key `ec14af0d…` active, the previous key `revoked (rotated)`; signed `DEVICE_OWNER` report with a secure lock from the new key. A connection log on the host saw only the phone's address (10.0.0.27) on the port. |
| Remote lock | Passed: queued 03:41:23.0; delivered 03:41:23.1, acknowledged 03:41:23.8, verified 03:41:24.1; owner status `execution_confirmed`; host check `deviceLocked=1`, keyguard showing; outcome `verified` with the new key |

Found on the way: the host firewall dropped the phone's connections silently because the test server ran as `C:
vm4w
odejs
ode.exe` (an nvm link), while the firewall's Node.js allow rules name the real install paths. Running the server with the real `node.exe` fixed it; no firewall rule was changed. Over this path the phone's own agent showed no message while it waited, because the attempt had not timed out yet.

### Failure found by the run, and fix

**The phone's own key certificate carried impossible dates.** Its TEE wrote the leaf certificate for the new key as valid from 1970-01-01 to 1969-12-31, whatever the agent requested, so the server refused enrollment with `ATTESTATION_CERT_EXPIRED` (the root, the intermediates and the clocks were fine). Older, pre-KeyMint key storage is known to write such dates. **Fix (owner decision: narrow exception):** the server ignores the leaf's dates only when they are impossible (validity ends before it starts). The leaf is still authenticated by the signature chain, and its freshness still comes from the single-use challenge. A leaf with ordinary dates that is expired or not yet valid is still refused, and every other certificate keeps its strict date check (`androidKeyAttestation.cjs`, four tests in `r6-attestation.unit.test.js`). An attestation refusal is now logged with the failing certificate's position, issuer and dates.

### Not covered by this run

- The web Protection Center page itself (the owner side was driven by a script against the same routes).
- A release-signed build, StrongBox, and screen off / Doze with the phone left alone (the screen was kept on so the phone could not lock by itself).
- Duplicate delivery, expiry and key rotation on this phone (run on the emulator, section 2).

Earlier, separate work: enrollment, Device Owner provisioning, hardening and the local native lock on the same phone. See `DEVICE-TEST-REPORT.md`.

## Release gate

**Closed.** Sections 2 (emulator, software attestation) and 3 (LG LM-X320, hardware attestation) have passed. The gate stays closed until a run through the web Protection Center page and with a release-signed build passes. The migration must also be applied with approval, and push tokens must be encrypted at rest.
