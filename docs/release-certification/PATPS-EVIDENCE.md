# PATPS (integrated) evidence

Production remains NO-GO. Nothing here was deployed, migrated on production, or pushed.

## What was built, and what was deliberately not
The specification (`PAPTS_protection.txt`, V1.0-V1.8) builds its own device keys, command queue, receipts, audit chain and outbox. Those already exist as R6 device keys, the R7 trust / commands / audit chain and the recovery cases, and earlier instructions forbid a second command or authentication system. After confirming with the owner, PATPS was built **on top of** them.

| Spec part | Done as |
|---|---|
| Ownership state machine (V1.1) | `patps_device_ownership`; follows the real recovery case; never opens or closes a case |
| Capability detection (V1.0, V1.8) | `patps_device_capabilities` holds claims only; "verified" is derived on read from the R7 trust record |
| Evidence preservation (V1.7) | sealed `patps_evidence_snapshots` (sha256, append-only trigger) + R7 audit chain entry |
| Agent credential revocation (V1.8) | revokes the R6 key and R7 trust, cancels waiting R7 commands |
| Response Center screen (V1.8) | `StolenDeviceResponseCenter` on the Recovery page |
| Theft report + command queue (V1.2, V1.4-V1.6) | **not rebuilt**: `/recovery/report` and `POST /devices/:id/commands` already do this under one authorization policy |
| Own Ed25519 credentials, receipts, audit chain | **not rebuilt**: R6 keys, R7 receipts and R7 audit chain |
| Outbox / FCM / APNs wake-up (V1.7) | **not built**: no push provider exists; devices poll (spec itself lists this as outstanding) |
| Prisma models | **not added**: the repo applies SQL from `db/migrations`; adding models without a Prisma migration would cause drift |

## Commits (branch `security/isavecloud-release-hardening`)
`8c4f86f` API, migration and tests. UI commit follows in the same branch.

## Results (scratch PostgreSQL only)
| Suite | Result |
|---|---|
| `v101-patps-integrated.integration.test.js` | 18 / 18 |
| v99 + v100 + v86 together with v101 | 59 / 59 |

Covered: state follows an open/recovered/closed case, MISSING escalates to STOLEN but never back, dispute/revocation not overwritten, R7 audit entries, owner-only (404) and signed-out (401); claims never verified without the R7 trust record, stale trust stops verifying, reset protection never verified, strict agent report; snapshot sealed, append-only, needs recent MFA; revoke needs confirmation + recent MFA + same-device rule, cuts key/trust/commands and the device is then refused commands.

## Not tested / open
- Browser test of the Response Center and the two Recovery buttons; no screenshots.
- The agent route `/r7/agent/capabilities` is tested at the service level only (signed HTTP not exercised); the native agent does not call it yet.
- Migration `20261201_patps_integrated.sql` is not applied to the dev database and not rehearsed as a production migration.
- Ownership transfer does not yet refuse a device whose PATPS state is reported (`isReported()` exists for that); the existing recovery-case block still applies.
- Backup of a stolen device and restore to a new device use the existing backup/transfer services; nothing new was connected.
- Android Device Owner, Apple MDM, FCM/APNs, external audit checkpoint, physical-device tests, independent security review: not done.

---

# Managed theft protection: Prevent Wipe and Remote Wipe (from `PATPS-v1-v10-managed-theft-protection`)

Remote Wipe is **OFF** (`PATPS_REMOTE_WIPE_ENABLED` unset) and **cannot be queued** even if switched on, because nothing in this repository can verify that a device is managed (Android Device Owner or Apple supervised MDM). That one adapter always refuses. Production remains NO-GO.

## What was built
Migration `20261202_patps_managed_wipe.sql`, `apps/api/src/patps/` (service, router, adapters), agent routes `/r7/agent/patps/commands/pull` and `/receipt`, capability gating in the protection service, and Prevent Wipe / Remote Wipe items in the Protection Center More menu. Lock, Locate, Lost Mode and Backup stay on the R7 queue; this separate queue is only for the two destructive/policy commands.

## Adapters: connected vs not
| Adapter | State |
|---|---|
| Step-up | Connected: MFA on this session within 5 minutes, and not from the target device. Limit: the session field is recent, not bound to the exact action. |
| R7 audit | Connected: same transaction, so an audit failure undoes the action. |
| Recovery review | Connected: an open MISSING/STOLEN case with preserved evidence. Limit: no independent second reviewer exists. |
| Backup readiness | Connected: completed, encrypted, checksummed, under 24 hours old. Limit: a restore is not test-run. |
| Receipt signature | Connected: ECDSA P-256 with the device's active R6 hardware key over the nonce and payload digest. |
| Management attestation | **Not connected. Always refuses.** Needs a real Android Device Owner / Apple MDM verifier. |

## Results (scratch PostgreSQL only)
`v102-patps-managed-wipe.integration.test.js`: 26 / 26. Together with v99, v100, v101 and v86: 59 / 59 (no regression). A mutation check (signature verification disabled) made the receipt-signature test fail, as it should.
Covered: wipe disabled by default; signed-out 401; MFA required; unmanaged refused; wrong typed confirmation; missing case or key; other owner's device 404; each failed check queues nothing; one active wipe per device; idempotent replay; audit failure rolls back; pull marks delivered (never done) and expires stale commands; receipts completed only when nonce, digest and signature match and the OS reports the erase, once only; failed receipts are FAILED; Prevent Wipe records a verified policy; real adapters for step-up, recovery review, backups and the P-256 signature.

## Not done / not validated
- No Android Device Owner provisioning or DPC, no Apple ADE/MDM server or APNs, no native receipt signing. `ManagedDevicePolicy.kt` from the kit is a helper only and was not added.
- No physical-device test; a real wipe has never been run.
- No browser test of the new menu items or dialogs.
- The migration is not applied to the dev database.
- Release gates in the kit's `docs/RELEASE-GATES.md` are all still open (penetration test, independent review, privacy/legal review, certification record).


---

# PATPS engines: SIL + REP + DFE (branch `feature/patps-sil-rep-dfe`)

Design, routes and configuration: [docs/patps-engines/INTEGRATION.md](../patps-engines/INTEGRATION.md). Production remains NO-GO; destructive operations remain disabled.

## Results (scratch PostgreSQL only)
| Suite | Result |
|---|---|
| Package tests (`engines/test`, 4 files) under Jest | 15 / 15 (after 2 fixes to bugs in the packages' own tests) |
| `v103-patps-engines.integration.test.js` | 27 / 27 |
| v100 + v101 + v102 + v86 (regression) | 73 / 73 |
| Strict `tsc` build of the engines; web `tsc` on the Protection Center | clean |

Mutation checks: removing the R6/R7 gate before signing, and removing the "stored event must equal what was signed" check, each made a test fail.

## What the tests cover
- **SIL:** no signing key means nothing is signed or queued; signed-out 401; bad action 400; an enrolled device is authorized, signed, audited to the SIL and R7 chains and queued; R6/R7 refuses un-enrolled or stale devices; step-up required; other accounts 404; Remote Wipe off, Prevent Wipe needs a managed device; the audit is append-only; receipts need a valid hardware-key signature over the exact binding; the KMS signer.
- **REP:** a signed event is stored with one critical incident, a reserved id and an audit entry; replay refused; a bad signature, a body that is not what was signed, a stale event and an unauthenticated agent are all refused and the event id is released for a correct retry; stale, revoked or unsupported devices are not trusted; repeat events update one incident; events are append-only; status is `no_agent`, `active` or `stale` (a stale attestation or heartbeat never reads as protected); the owner can triage or resolve but not "contain".
- **DFE:** only ciphertext and a wrapped key are stored; decrypt needs a fresh MFA step-up; objects are immutable and private; tampered ciphertext is detected; no key management means nothing is encrypted; a local key is refused in production; size and id validation; key rotation through SIL with step-up re-wraps keys and data still decrypts without the old key; the AWS KMS wrapper binds the key to tenant and object; posture states (none, stale, disabled, enabled) are told apart and the source is what the server verified.

## Not done / not validated
- The R6-signed device HTTP path (`/r7/agent/rep/*`) is not exercised (signed agent requests); the handlers are tested through their service and ports, and the route wiring only loads.
- No signed native agent sends REP events or posture; no process, file-system or ransomware sensor exists; the posture scripts are read-only examples.
- No real KMS (AWS or other) has been run; the local development key is not production-grade; no key-compromise or recovery exercise.
- Backup restore does not include wrapped-key recovery yet; there is no streaming path for large files and no malware scanning.
- Migrations `20261203_*` are not applied to the dev database and not rehearsed as a production migration.
- Android and iOS posture, privacy and telemetry review, false-positive measurement, penetration test, independent review: not done. The release gates in `docs/patps-engines/**/RELEASE-GATES.md` and `PRODUCTION-GATES.md` are all open.
- No browser test of the Protection Center changes.


---

# PATPS ARPE: anti-reset protection (branch `feature/patps-arpe`)

Design and limits: [docs/patps-engines/arpe/INTEGRATION.md](../patps-engines/arpe/INTEGRATION.md). Production remains NO-GO.

**Anti-reset (the factory-reset restriction) is NOT active for any device and cannot be enabled yet**: it needs Android Device Owner or Apple supervised MDM, and nothing in this repository can verify either. What was built and tested is the hardware-key tier (owner proof, quarantine on tamper/reset signals, recovery through a new key, signed receipts) and the fail-closed managed tier.

## Results (scratch PostgreSQL only)
| Suite | Result |
|---|---|
| Package test (`engines/test/arpe-policy.test.ts`) under Jest; all engine package tests | 4 + 15 = 19 / 19 |
| `v104-patps-arpe.integration.test.js` | 17 / 17 |
| v101 + v102 + v103 + v86 (regression) | 90 / 90 |
| Strict `tsc` build of the engines; web `tsc` | clean |
Mutation checks: accepting managed proof, and letting a hardware key count as managed enrollment, each made tests fail.

## Covered
Sign-in, step-up and owner-only access; wrong or unavailable owner proof; unsupported platforms; enrollment cannot start without a platform provider and leaves nothing half-done; with a provider it starts but can never complete (managed proof unavailable, hardware key rejected); the reset-protection policy cannot be enabled for unmanaged, stolen or provider-less devices; a managed device's policy is queued until a signed receipt, which needs the device's own signature and works once; heartbeat changes nothing; "management removed" quarantines (keys, trust, waiting commands, backup hold, owner notice, audit) and cuts off the device's own signals; a device cannot report a reset or attestation failure about itself, replay a signal or send an unsigned one; the owner can report a reset (step-up, not from the device, own devices only); history and signals are append-only; recovery moves to `REENROLLMENT_PENDING` with a new generation, keeps the new key and revokes the old; a stolen device stays STOLEN; recovery is refused without a new key, with the old key, a wrong fingerprint, managed proof, wrong owner proof, no step-up, or from the device itself.

## Not done
- No Android Device Owner (DPC) provisioning, no Apple ADE/MDM server or APNs, no platform provider adapter; no physical-device reset test; `ArpeDeviceOwnerPolicy.kt` is not built into any app.
- The signed device HTTP routes are exercised through their handlers, not over signed HTTP; no native agent sends these signals yet.
- Your Galaxy has no serial number or IMEI stored, so owner proof is unavailable for it until they are recorded.
- No independent notification channel (e-mail or SMS); no retention job honours the backup hold because none exists.
- Migrations `20261204_*` are not applied to the dev database; no browser test of the details panel; release gates in `docs/patps-engines/arpe/RELEASE-GATES.md` are all open.

---

# ARPE: release-readiness update (phases 1, 3, 4). Verdict is still NO-GO

Nothing below changes a label or bypasses a gate. ARPE cannot make any device MANAGED_ACTIVE: managed enrollment (phase 2) and physical validation (phase 5) are not done.

## Phase 1: database and backend foundations (done on dev, tested)
- PATPS migrations `20261201 .. 20261205` apply strictly in alphabetical order (`scripts/patps-migrations.cjs`, one transaction per file, stop at the first failure). An ordering bug the test helper had hidden was found and fixed (`20261203_z_...`).
- Rehearsed on a disposable copy of the dev database restored from a fresh backup (apply, verify, apply again, unconfirmed rollback refused, confirmed rollback, re-apply, core row counts unchanged), then applied to the dev database. Rollback script: `db/rollback/patps-20261201-20261205.rollback.sql` (destructive, needs `SET patps.confirm_rollback = 'yes'`). Not applied to production.
- Tests: `v105` (migration order, idempotency, rollback, append-only triggers).

## Phase 3: signed device communication (tested over real HTTP)
- `v106`: R6-V2 signed requests through the real Express stack: valid, replayed nonce, stale and future timestamp, tampered body, another key, wrong device id, revoked key, invalid event signature; effects (quarantine, policy receipt, REP incident, disk posture).
- Devices cannot report `RESET_SUSPECTED` or `ATTESTATION_FAILED` about themselves. Policy state changes only on a signed receipt.
- Not covered: a real device agent producing these signatures (no native agent exists).

## Phase 4: notifications and backup hold (tested on scratch PostgreSQL)
- Notifications are durable jobs (`arpe_notification_jobs`, IN_APP and EMAIL) written in the quarantine transaction, delivered by a worker (`src/patps-engines/arpe-phase4.js`, started from `src/index.js`) with exponential backoff (30 s .. 24 h) and `max_attempts`. Status is visible to the owner in `GET /arpe/devices/:id` (`notices`).
- SENT means the provider accepted the message (e-mail: Resend returned an id). Delivery to the inbox is NOT tracked (no provider webhook). With no provider configured the e-mail job is FAILED (`EMAIL_PROVIDER_NOT_CONFIGURED`), never SENT. A real e-mail to a real inbox has not been verified.
- Correction of an earlier statement: the repository already had a per-backup legal hold. ARPE now uses it: `metadata.securityHold` is honoured by the same delete guard (`lib/legal-hold.js`), separate from staff `legalHold`. Backup job-status updates no longer overwrite either flag.
- The worker marks the hold with a verified backup only when one is COMPLETED, encrypted, has a checksum and size. Release (`POST /arpe/devices/:id/backup-hold/release`) needs: fresh step-up, recovery finished, a new device key enrolled after the quarantine, a verified backup still valid. It clears only `securityHold`, is audited, and a staff legal hold stays.
- Evidence is preserved if management is removed: the trust history, signals and enrollment events are append-only (triggers), the hold keeps backups, and the owner sees a status instead of a deleted record.
- Tests: `v107` (8), `v104` (17, owner notice now via the job).
- Status honesty: an unmanaged device shows "Enrollment required" for anti-reset, not "Unsupported".

## Gate checklist (manual: this table is not automated evidence)
| Gate | State |
|---|---|
| Migrations applied and rehearsed on dev | Done (dev only) |
| Transactional enrollment/trust/command/audit/hold records | Done, scratch + dev schema |
| R6/R7 recovery authorization preserved | Done, tested |
| Signed requests, freshness, replay, over real HTTP | Done, tested |
| Signed policy acknowledgement | Done for the route; no device produces one |
| Reset/tamper receipts from a device | Route done; no device agent |
| Durable notification queue with retries | Done |
| Owner e-mail verified to a real inbox | OPEN |
| Backup hold with verified completion and release rules | Done, tested |
| Managed enrollment (Android Device Owner, Apple supervised MDM/APNs) | OPEN (phase 2) |
| Physical validation on managed Android and Apple devices, release certification | OPEN (phase 5) |

---

# ARPE WP-A: managed enrollment foundation (uncommitted at the time of writing). Verdict still NO-GO

**Not proven:** that the real Google Android Management API provider works. No enterprise, service account or device is connected. The provider is tested only through a stand-in HTTP transport, and the evidence it produces is labelled `FIXTURE` and is refused unless a test switches it on (`setEvidencePolicy`, which throws outside `NODE_ENV=test`). The production gate stays closed until real enterprise enrollment and provider verification are demonstrated.

## What was built
- Migration `20261206_patps_arpe_managed_enrollment.sql`: `arpe_provider_bindings` (server-created binding, one open binding per device, one provider device per binding), `arpe_management_attestations` (append-only provider checks, accepted or rejected, with `evidence_source` PROVIDER_API or FIXTURE), `arpe_platform_commands` (leased command queue). Rehearsed on a disposable copy of dev (apply, re-apply, rollback, re-apply, row counts unchanged) and applied to the dev database.
- `src/patps-engines/arpe-google-amapi.js`: AMAPI client (service-account JWT, fixed Google hosts, resource names constrained to the configured enterprise). Null unless `ARPE_AMAPI_ENTERPRISE` and `ARPE_AMAPI_SERVICE_ACCOUNT_JSON` are both set. Field names are from the public reference and are unverified against live Google.
- `src/patps-engines/arpe-management.js`: evaluation (DEVICE_OWNER, ACTIVE, enrollment binding echoed as `enrollmentTokenData`, enterprise, `policyCompliant === true`, status report under 24 h), 30-minute evidence lifetime, revalidation before policy enforcement, command queue and pull.
- `POST /api/v1/r7/agent/arpe/commands/pull` (R6-V2 signed: freshness, nonce replay, key binding; commands bound to the verified device id; leased 60 s; quarantined devices get 403).
- Fail-closed behaviour: no provider configured, Apple, unreachable provider, stale/rejected/fixture evidence, self-asserted Device Owner: none make a device managed. `managed` is now derived only from fresh accepted provider evidence (the old `patps_management_enrollments` row no longer counts for ARPE).

## Tests
- `v108-patps-arpe-managed-enrollment.integration.test.js`: 24 tests (4 without a database). v104 (17), v105, v106 (15), v107 (8) still pass.
- A rejected check is written on its own connection so it survives the rolled-back request.

## Still open
- Real AMAPI enterprise, service account, enrollment token and a real device (blocked: decision on management architecture, approved test device).
- Token delivery to the device (QR provisioning endpoint, WP-B) is not built; the token is never stored by the server.
- Under AMAPI the policy receipt should come from Google's read-back, not only a device-signed receipt. Not built.
- Missed-heartbeat sweeper, Apple MDM (WP-C), physical validation (WP-E), real-inbox email test (WP-D).
