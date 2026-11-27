# IDPCS V1.0 evidence (Protection Center: Eye, Settings, More)

Production remains NO-GO. Nothing here was deployed, migrated on production, or pushed.

## Commits (branch `security/isavecloud-release-hardening`)
| Commit | What |
|---|---|
| `6c9108f` | Eye: read-only Device Security Details side panel |
| `f243071` | Settings: Device Protection Settings (PostgreSQL, version checks, agent sync routes, four states) |
| `94ba65e` | IDPCS API: evidence-based snapshot, capabilities, device security events, report |
| `c0b5961` | More menu, evidence-based cards and table, IDRIMS images, security vs preference events |

## Automated results (scratch PostgreSQL only)
| Suite | Result |
|---|---|
| `v99-protection-settings.integration.test.js` | 12 / 12 |
| `v100-device-protection.integration.test.js` | 10 / 10 (includes the pure score tests: 40+30+18+8 = 96; any unverified, stale, missing or out-of-range part gives null) |
| `v86-r6-completion.integration.test.js` | 19 / 19 (R7 router changed; no regression) |
| Web `tsc --noEmit` on the touched files | no errors |

## What the code now guarantees
- The score is null ("Unverified") unless all four parts are verified and fresh. Update status has no data source yet, so no device currently has a score.
- "No scan data" is distinct from "no threats detected" and "threats detected"; threat counts come from the device scan result the server already normalizes.
- An offline or un-enrolled device is shown as Unverified or "Last verified", never "Protected" or 100%.
- Remote wipe and Play Alarm are never offered (capability list says why). Lock, Locate, Backup and Lost Mode need a fresh enrolled device.
- Ordinary preference changes (appearance, language, profile) are not shown as security activity.
- The scan is described as diagnostics, not antivirus; the "Malware and virus" option was removed.
- Update OS opens instructions; iSaveCloud does not install system updates.
- Ownership transfer clears the previous owner's protection settings.

## Not tested (open)
- No browser test of the Eye, Settings or More interfaces, and no screenshots.
- No test with a real enrolled device agent: the agent routes (`/r7/agent/protection-settings/pull` and `/ack`) are tested at the service level only (not signed HTTP), and the native agent does not call them yet.
- The new migration `20261130_device_protection_settings.sql` has not been applied to the dev database or rehearsed as a production migration.
- Ownership-transfer cleanup of protection settings is not covered by an automated test.
- CSRF behaviour of the new write routes matches the existing device routes (Bearer session); it was not separately tested.
- The More menu's Backup, Lock and Locate use `POST /devices/:id/commands`. The Backup support on that route is in commit `312f1a2` on branch `feature/unified-device-command-authorization`, which is not merged; until it is, Backup from the menu returns an unsupported-command error.
- The IDRIMS catalog is empty in the dev database, so every device still shows the generic image.

## Reconciliation with the IDPCS kit
The kit's `actions` dispatcher and `/protection/settings` were not mounted: they would duplicate working routes (commands, rename, security-scan, device removal) and the existing protection settings service, which is wider than the kit's eight fields. The kit's score rule and the events/snapshot ideas were adopted. The kit's ownership epoch does not exist in this repository; settings are keyed by device and cleared on transfer instead.
