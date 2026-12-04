# Web-initiated remote lock (agent-reported Device Owner): status

Branch `feature/r7-android-lock-delivery`. Last updated 2026-12-04.

## Release status

| Item | Status |
| --- | --- |
| Code implementation | Completed |
| API and push tests | Passed (reported below) |
| Android unit tests and APK build | Passed (reported below) |
| Local physical-device native lock (no server) | Passed, 2026-12-03 (Gate 4b, `DEVICE-TEST-REPORT.md`) |
| Remote emulator workflow (web → R7 → FCM → agent → lock → verified evidence) | Pending |
| Remote physical-device workflow | Pending |
| Production release | Not approved |

Next step: the remote emulator test, then the remote physical-device test.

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
| Android JVM unit tests (`:app:testDebugUnitTest`) | 58 passed. `:app:assembleDebug` built with Firebase. |

The three R7 suites that still queued `LOCK_DEVICE` through R7 (`r7-command-results`, `r7-command-results-migration`, `r7-theft-lock-progression`) now cover each provider. `ANDROID_DEVICE_OWNER_LOCK` carries the evidence, duplicate, conflict, append-only and audit checks. `LOCK_DEVICE` is asserted to be refused by R7 at every route, including rows written before Tenant MDM took over locks. A theft automation is asserted to fail with `MDM_DELEGATION_REQUIRED` and queue nothing, because automated locks are paused.

Still failing for the same reason, and already failing at the branch base: `user-automation-device-lock` (8), `v85-zero-trust` (4) and `r6-agent-applications` (2). The last two run only with `RUN_DB_TESTS=1`. All three still expect R7 to queue or deliver `LOCK_DEVICE` or Lost Mode. They have not been changed yet.

### Database

Migration `apps/api/db/migrations/20261210_r7_android_lock_delivery.sql` has been applied only to throwaway test databases. **It has not been applied to any shared or production database.** Applying it needs a verified backup and approval. This branch is not merged into the release branch.

## 2. Emulator results: web-initiated remote lock

**Not run.** No emulator run has yet taken a lock requested from the web page through the wake-up, pull, `lockNow()` and signed evidence to a "Lock confirmed" status.

Earlier, separate work: the local native lock (the agent calling `lockNow()` as Device Owner, checked from the host) passed on an emulator. See `EMULATOR-NATIVE-LOCK-REPORT.md`. That run did not use the R7 queue, FCM or the web status.

To record here when run: date, emulator image and API level, server commit, whether the wake-up came by FCM or by the 15-minute periodic check-in, each status the page showed with its time, the server's verdict, and the host's independent keyguard check.

## 3. Physical-device results: web-initiated remote lock

**Not run.**

Earlier, separate work: enrollment, Device Owner provisioning, hardening and the local native lock passed on an LG LM-X320 (Android 10) with a debug-signed agent. See `DEVICE-TEST-REPORT.md`. That run did not use the R7 queue, FCM or the web status.

To record here when run: the same items as for the emulator, plus the phone model, Android version, key security level, whether the build was release-signed, and the screen off / Doze / offline-then-online cases.

## Release gate

**Closed.** The remote lock may not be described to users as available until both sections 2 and 3 above record a passing run. The migration must also be applied with approval, and push tokens must be encrypted at rest.
