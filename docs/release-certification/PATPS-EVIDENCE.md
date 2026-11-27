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
