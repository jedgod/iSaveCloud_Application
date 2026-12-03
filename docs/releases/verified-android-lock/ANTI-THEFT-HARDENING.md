# Anti-theft hardening

Product requirement: iSaveCloud locks the phone with the operating system's native security mechanism, preserves the owner's existing PIN or passcode, never wipes or resets the device, and makes unauthorized reset and reuse substantially harder within the protections Android and Apple provide. It does not claim a stolen phone cannot be erased.

## Android (implemented; emulator verified; physical device pending)
A separate, auditable policy applied by the agent when it is the **Device Owner**:

| Policy | Purpose |
| --- | --- |
| `DISALLOW_FACTORY_RESET` | Block factory reset from Android settings |
| `DISALLOW_SAFE_BOOT` | Restrict safe-mode boot |
| `DISALLOW_ADD_USER` | Prevent additional users |
| `DISALLOW_DEBUGGING_FEATURES` | Restrict debugging features (on a test phone this stops the next USB debugging session) |
| Factory Reset Protection policy (Android 11+) | Names the accounts allowed to set the phone up after a reset. Optional; unsupported below Android 11 |

Server (`apps/api/src/r7/hardening.cjs`, migration `20261209_r7_device_hardening.sql`): the owner requests a policy (owner, attested fresh device, MFA step-up). The key-authenticated agent pulls it (`/agent/hardening/pull`) and reports (`/agent/hardening/report`). The server keeps these apart and never shows a restriction as active because a request was sent or Android accepted a call:

- `requested`: the owner asked; no report for this policy version yet.
- `applied_unconfirmed`: Android accepted the call but did not return the restriction as set.
- `readback_confirmed`: a report signed by the device key says Android itself returned it as set, from a Device Owner. This is the device's signed word; the server cannot read the phone.
- `failed`: Android refused, or the agent is not the Device Owner.
- `changed_after_confirmation`: confirmed earlier for this version, no longer read back as set.
- Removal is `removal_pending` until a read-back shows it unset, then `removed_confirmed`. Reports are append-only; a report for an old policy version is refused.

Agent (`HardeningSync`, `DevicePolicyHardeningAdmin`): only the four named restrictions are ever touched; a server name that is not one of them is refused. Each restriction is read back both from the admin's own view and from Android's enforcement before it is reported as read back.

**Limits.** `DISALLOW_FACTORY_RESET` does not stop every recovery-mode or hardware-assisted erase. Factory Reset Protection makes reuse after an erase harder; it does not make erasing impossible. The lock itself (`lockNow()`) keeps the owner's credential and never resets it.

**Evidence so far.** Server: 9 PostgreSQL tests of the state machine plus an HTTP test through the device-key routes. Agent: 5 JVM tests with a fake Android. Emulator (Android 16, Device Owner set with `dpm set-device-owner`): the restrictions are set, read back from Android and removed; an unknown name is refused. This found a real bug the fakes could not: Android's keys are strings such as `no_factory_reset`, not our names, and passing ours was silently ignored. Not yet done: a physical Device Owner phone, Factory Reset Protection behavior on a real reset, a full signed round trip from a hardware-enrolled device.

## iOS (separate Apple MDM workstream; nothing implemented)
- Supervised enrollment is required.
- Use Apple's real MDM `EnableLostMode` command for theft locking. Never `ClearPasscode`.
- Configure the supported restriction against erasing content and settings.
- Use Activation Lock within Apple's supported management and ownership arrangements.
- Ordinary app notifications are not equivalent to MDM Lost Mode. Needs a real MDM service, APNs and Apple enrollment; it is never simulated.

## Release gates
1. Android emulator: hardening restrictions implemented and verified. **Done.**
2. Android physical device: Device Owner, policy read-back, Factory Reset Protection behavior and the native OS lock on a separate authorized test phone. **Pending** (the Samsung is not to be reset; the LG is the intended test phone and is not yet visible to `adb`).
3. iOS: supervised enrollment, Lost Mode, erase restriction and Activation Lock on real Apple MDM. **Pending.**
