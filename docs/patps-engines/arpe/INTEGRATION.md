# PATPS ARPE (anti-reset protection) in iSaveCloud

Branch: `feature/patps-arpe`. Production remains NO-GO. The package (`isavecloud-patps-arpe-v1-v5`) is added unchanged as TypeScript in `apps/api/engines/src/arpe`, compiled with the other engines; its test runs unchanged under Jest. The Android Device Owner helper is kept as a reference at `apps/api/engines/arpe-native/ArpeDeviceOwnerPolicy.kt` and is **not** part of any app build.

## The honest summary: two trust tiers
| Tier | What it is | Status here |
|---|---|---|
| **Hardware-key trust** | R6 hardware key + R7 trust. A reset device must enrol a NEW key to be trusted again. | **Real and tested.** |
| **Managed trust** | Android Device Owner or Apple supervised MDM. Needed to restrict factory reset (`DISALLOW_FACTORY_RESET`, Apple restrictions). | **Not available.** No verifier, no DPC, no MDM server. |

Because managed enrollment cannot be verified, **no device can become `MANAGED_ACTIVE`, and the factory-reset restriction cannot be enabled for any real device.** The server will not claim otherwise: `anti-reset/enable` is refused (`MANAGED_ENROLLMENT_REQUIRED`), the status says "Unsupported", and a queued policy is shown as queued, never applied, until the device sends a signed receipt.

## What works
- **Owner proof** (independent of the session): the last four characters of the device's serial number or IMEI. A device with neither on record is refused (`OWNER_PROOF_UNAVAILABLE`); your Galaxy has none stored, so it cannot be proven this way until they are recorded.
- **Step-up:** fresh MFA on every ARPE action; recovery and reports are never accepted from the device they affect.
- **Quarantine** on a tamper/reset signal: all R6 keys revoked, R7 trust revoked, waiting R7 and PATPS commands cancelled, backups held (`arpe_backup_holds`), owner notified in the Activity Log, state `QUARANTINED`, audit to the SIL and R7 chains. Done in one transaction.
- **Signals:** a device (R6-signed, signed body, replay-protected) may report `HEARTBEAT`, `MANAGEMENT_REMOVED`, `POLICY_CHANGED`, `DEVICE_REENROLLED`. It may **not** assert `RESET_SUSPECTED` or `ATTESTATION_FAILED` about itself. The owner can report a suspected reset (`POST /arpe/devices/:id/report-reset`).
- **Reset recovery:** owner proof + step-up + a NEW R6 key created after the quarantine + fresh R7 trust. Old keys go, the new key stays, the trust generation increases, the state becomes `REENROLLMENT_PENDING`. A stolen device stays `STOLEN` (recovery never clears a theft report).
- **Policy receipts:** `POST /r7/agent/arpe/policy-receipt` (signed) moves a queued policy to applied or failed, once.

## Routes
Owner: `POST /arpe/devices/:id/enrollment/start`, `/enrollment/complete`, `/anti-reset/enable`, `/reset-recovery`, `/report-reset`; `GET /arpe/devices/:id`. Device (R6-signed): `POST /r7/agent/arpe/signals`, `/r7/agent/arpe/policy-receipt`.
The service runs in one transaction per request, so the package's own router (which answers before any commit) is compiled but not mounted; paths and bodies follow it.

## Adapters (the package's ports)
Bound in `apps/api/src/patps-engines/arpe-ports.js` (header comment lists each). Platform enrollment and policy delivery need a provider (Android Enterprise / Apple MDM adapter); none exists, so they refuse (`PLATFORM_PROVIDER_UNAVAILABLE`) and leave nothing half-done. `arpe_trust_history` is append-only and the current state is its latest row.

## Defects found
1. **Savepoints:** in PostgreSQL a failed statement aborts the transaction and `COMMIT` then silently becomes `ROLLBACK`. A tolerated "table does not exist" query inside a transaction therefore undid a whole quarantine with no error. Fixed with `optionalQuery` (savepoints) in the shared helper, also used by the REP/SIL device lookups.
2. **Timestamps:** `now()` is the start of the transaction, so two state changes in one request tied and "latest state" was ambiguous. History rows use `clock_timestamp()`.
3. **Package gaps:** the package has no table for the current state (derived from history), no receipt endpoint, and its "attestation" and "enrollment proof" are undefined contracts; this integration defines them (see `arpe-ports.js`).
4. **Backup retention:** nothing in the repository deletes device backups today, so the hold is a record that any future retention job must honour.

## Limits (not hidden)
Anti-reset is a platform restriction and cannot stop recovery-mode, bootloader, hardware or offline resets. Reset detection by the server is limited to signals and owner reports; a thief who wipes the phone offline sends nothing. The owner notice is in-app only (no independent e-mail or SMS channel).
