# ARPE implementation plan: from NO-GO to a certifiable candidate

Branch `feature/patps-arpe` at `d1f9e69`. Production stays NO-GO until every gate below has recorded evidence. Nothing in this plan changes a label or bypasses a gate.

## 1. Where the branch stands (inspected, not assumed)

| Area | State | Where |
|---|---|---|
| Migrations 20261201 .. 20261205 | Strict order, rehearsed, applied to dev only | `apps/api/db/migrations`, `scripts/patps-migrations.cjs`, `scripts/rehearse-patps-migrations.cjs`, `db/rollback/patps-20261201-20261205.rollback.sql` |
| Signed device routes | R6-V2 over real HTTP, tested (v106) | `src/r7/router.cjs` (`/agent/arpe/signals`, `/agent/arpe/policy-receipt`), `src/patps-engines/arpe-routes.js` |
| Quarantine, recovery, hold, notifications | Done, tested (v104, v107) | `arpe-ports.js`, `arpe-phase4.js` |
| Managed proof | **Always refused** (`MANAGEMENT_ENROLLMENT_UNAVAILABLE`, `arpe-ports.js:95`); no provider (`PLATFORM_PROVIDER_UNAVAILABLE`, lines 124/130) | `arpe-ports.js` |
| Android native | `ISaveCloudDeviceAdminReceiver.kt` (6 lines), `FormatProtectionManager.kt` (applies `DISALLOW_FACTORY_RESET`/`SAFE_BOOT`/`ADD_USER` only if already Device Owner), `DeviceControlModule.kt` (`getCapabilities`, managed-reset status) | `apps/mobile/iSaveCloudApp/android/app/src/main/java/com/isavecloud/mobile/` |
| Mobile signing | `src/security/deviceKey.ts` is the only R6 signer. **No mobile code calls any `/agent/arpe/*` route**, and there is no route the device can pull a policy or enrollment challenge from | `apps/mobile/iSaveCloudApp/src/security/deviceKey.ts` |
| Apple | Contract documents only (`APPLE-MDM.md`); no MDM server, no APNs | `docs/patps-engines/arpe/APPLE-MDM.md` |
| Gate definitions | `ARPE 1..5` in `docs/patps-engines/arpe/RELEASE-GATES.md`; certification docs in `docs/release-certification/` (`DEVICE-TEST-MATRIX.md`, `FINAL-EVIDENCE-MATRIX.md`, `RELEASE-VERDICT.md`, `PATPS-EVIDENCE.md`). `DEVICE-TEST-MATRIX.md` and `RELEASE-VERDICT.md` have no ARPE section yet | `docs/` |

## 2. Decisions the owner must make (they change what gets built)

1. **How the server learns a device is Device Owner.** A device reporting `isDeviceOwnerApp()` about itself is self-asserted and must not count. Options: (a) Android Management API (AMAPI) enterprise binding, where Google reports the device's managed state and policy compliance to the server (recommended; needs a Google Cloud project, a service account and an enterprise); (b) Play Integrity verdict only (proves a genuine device and app, not management; insufficient alone); (c) QR/zero-touch provisioning with our own DPC plus a server-checked provisioning token (proves enrollment happened through our flow, not that it still holds). I recommend (a) for the managed tier, with (c) as the enrollment path.
2. **Apple.** Needs an Apple Developer Program account, an MDM push certificate and an Apple Business Manager/ASM-supervised test device. Without those, phase 2 for Apple cannot start; the plan keeps iOS as "Enrollment required".
3. **Email provider** for owner notices: confirm Resend settings (`RESEND_API_KEY`, `PASSWORD_RESET_FROM`) for a non-production sender so a real-inbox test can run.
4. **Test hardware:** a spare Android phone that may be factory reset and provisioned as Device Owner (the Galaxy A03s is the enrolled daily device; do not use it without explicit say-so), and an iOS supervised device.

## 2a. Decisions recorded (owner, 2026-11-27)

1. **Android Device Owner proof:** independent provider evidence, never an agent assertion. Android Management API (AMAPI) is the preferred provider, subject to validating the exact management mode Google returns. The server creates a one-time enrollment token with personal use disallowed, binds the Google device to the iSaveCloud device through a server-created binding, reads the device resource from Google itself, and requires `managementMode = DEVICE_OWNER`, state ACTIVE, the expected enterprise and enrollment association, and a compliant policy state. It stores the resource identity, evidence time and verdict, and re-reads the provider before granting or renewing enforcement.
   **Open architecture question:** AMAPI's policy controller is Android Device Policy, not the iSaveCloud `DeviceAdminReceiver`. Which component owns enforcement (and so produces the policy read-back) must be decided before WP-B. WP-A does not assume the existing receiver becomes the AMAPI controller.
2. **Apple:** stays "Enrollment required" until the Apple prerequisites and a real supervised MDM flow exist and are tested. No simulation; no local-signal protection.
3. **Email:** non-production Resend sender and authorized test recipients only; credentials in secrets management; no production or bulk sending.
4. **Spare phone:** none identified or authorized. The Galaxy A03s stays untouched. No factory reset or provisioning until a specific device and the destructive test are explicitly approved.

Status: WP-A built and tested on a scratch database and the dev database (see section 3). WP-B waits on the management-architecture decision, WP-C on Apple prerequisites, WP-E on an approved device. WP-D's email test configuration is prepared separately.

## 3. Work packages, in order

### WP-A: Phase 2 server side, provider-neutral (no hardware needed; can start now)
Goal: a device can fetch what it must apply and the server can verify management from an independent source.

- Migration `20261206_patps_arpe_managed_enrollment.sql` (after `20261205_patps_arpe_phase4.sql`; also add to `patps-migrations.cjs` regex `/^2026120[1-6]_/` and EXPECTED, and the rollback script):
  - `arpe_management_attestations` (id, tenant_id, device_id, platform, source CHECK IN ('AMAPI','APPLE_MDM'), external_device_ref, state, policy_compliance, evidence_digest, observed_at, expires_at). Append-only trigger via `patps_engines_reject_mutation`.
  - `arpe_platform_commands` (id, tenant_id, device_id, kind CHECK IN ('ENROLL','APPLY_POLICY','REMOVE_POLICY'), challenge_id, payload_hash, state, lease_until, attempts), unique open command per device+kind.
- API:
  - `POST /api/v1/r7/agent/arpe/commands/pull` (R6-signed; returns the queued enroll/policy command with challenge and policy version) in `src/r7/router.cjs` -> `arpe-routes.js agentPull()`.
  - Replace the injected-only provider with `src/patps-engines/arpe-provider.js`: `enqueueEnrollment` / `enqueuePolicy` write `arpe_platform_commands`. Wire it as the default in `arpe-routes.js` (`provider`), so `PLATFORM_PROVIDER_UNAVAILABLE` disappears only when the command table exists, not because of a flag.
  - `verifyEnrollmentProof` MANAGED_PLATFORM branch (`arpe-ports.js:95`): accept only when a non-expired `arpe_management_attestations` row from an independent source (AMAPI/Apple MDM, never the app) matches the device, challenge and platform. Self-reported proof keeps returning 403.
- Tests `v108-patps-arpe-managed-enrollment.integration.test.js`: pull is signed and device-scoped; a replayed pull is refused; self-asserted Device Owner is rejected; expired or other-device attestation is rejected; a command cannot be leased twice; a managed device reaches MANAGED_ACTIVE only with attestation plus signed receipt; removing the attestation or a `MANAGEMENT_REMOVED` signal quarantines.
- Acceptance: v104/v106/v107/v108 pass on scratch DB; strict migration order test lists 9 files; rehearsal passes; `MANAGEMENT_ENROLLMENT_UNAVAILABLE` is returned only when no attestation exists.

### WP-B: Android agent (needs a reset-able physical phone)
- `deviceagent/admin/ISaveCloudDeviceAdminReceiver.kt`: implement `onProfileProvisioningComplete`, `onDisabled`/`onDisableRequested` (emit `MANAGEMENT_REMOVED` signal), and policy-change callbacks.
- New `deviceagent/arpe/ArpeAgent.kt` (WorkManager, ~15 min): pull command, apply via `FormatProtectionManager`, **read back** restrictions, sign and post `/agent/arpe/policy-receipt` and `/agent/arpe/signals` (heartbeat).
- `src/security/deviceKey.ts`: export a `signAgentRequest(target, body)` used by the agent so the native worker and JS share one R6-V2 signer; do not add a second key.
- DPC provisioning: QR provisioning payload generated by the server (new `GET /api/v1/arpe/devices/:id/provisioning-qr`, step-up required, single use, 15 min).
- Acceptance: on a factory-reset test phone provisioned as Device Owner, policy receipt reports the read-back state; removing the DPC emits `MANAGEMENT_REMOVED` and the server quarantines; recovery issues a new R6 key.

### WP-C: Apple supervised MDM (blocked on decision 2)
Separate service `apps/api/src/patps-engines/apple-mdm/` (check-in/command endpoints over mTLS, APNs push), `arpe_platform_commands` reused. Do not start without the certificate and a supervised device. Until then iOS stays "Enrollment required".

### WP-D: Phase 4 closure
- Real-inbox email test: send a quarantine notice to a test mailbox, record the provider id and the mailbox receipt in the evidence file. Optionally add a Resend webhook (`POST /api/v1/webhooks/resend`, signature verified) to move SENT to DELIVERED; until then docs keep "accepted, not delivered".
- Add `GET /api/v1/arpe/notifications/failed` for operators (staff role) so FAILED jobs are visible.
- Acceptance: one email received by a human; evidence row in `PATPS-EVIDENCE.md`.

### WP-E: Phase 5 physical validation and certification
Add an ARPE section to `docs/release-certification/DEVICE-TEST-MATRIX.md` with columns: model, OS build, enrollment mode, reset path (Settings reset, recovery-mode wipe, safe boot, adb/fastboot, remote), expected, actual, reviewer, date. Required rows: factory reset blocked in Settings (expected: blocked); recovery-mode and bootloader paths (expected: NOT preventable, must produce the reset-detected quarantine on next contact, never a claimed block); DPC removal; offline reset; recovery with new key and backup restore. Then update `RELEASE-VERDICT.md` and `FINAL-EVIDENCE-MATRIX.md` with the gate states. Independent security review is a person outside this session.

## 4. Gate mapping

| Gate (RELEASE-GATES.md) | Closed by | Evidence |
|---|---|---|
| ARPE 1 owner proof, challenge, fresh proof | v104 today; WP-A for managed proof | tests |
| ARPE 2 Android Device Owner, read-back per OEM/OS | WP-B + WP-E | device matrix rows |
| ARPE 3 Apple supervised MDM/APNs | WP-C + WP-E | device matrix rows |
| ARPE 4 signed signals, replay, heartbeat, quarantine | v106/v107 done; WP-B heartbeat monitor (add a missed-heartbeat sweeper in `arpe-phase4.js`) | tests + device run |
| ARPE 5 recovery, new key, backup restore, physical reset, independent review | WP-E | matrix + reviewer sign-off |

New code item implied by ARPE 4: a missed-heartbeat sweeper (a managed device silent for N minutes becomes `RESET_SUSPECTED` with LOW confidence, owner-notified). Not built yet.

## 5. Order and first step
1. Owner answers decisions 1-4.
2. WP-A (no hardware).
3. WP-D email test (needs only a mailbox).
4. WP-B on the spare phone.
5. WP-E; WP-C when Apple prerequisites exist.

Each package: feature commit, scratch-DB tests, rehearsal of any new migration on a copy of dev before applying to dev, evidence appended to `PATPS-EVIDENCE.md`. No push, merge or deploy without the owner's approval.
