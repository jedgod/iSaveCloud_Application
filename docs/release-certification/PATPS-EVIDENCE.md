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
