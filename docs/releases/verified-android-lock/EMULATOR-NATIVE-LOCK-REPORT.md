# Emulator native lock report

Date: 2026-12-03. Device: Android emulator `emulator-5554` (Android 16), a disposable test device with the agent as Device Owner. **This is not physical-device certification.**

Harness: `apps/device-agent/certification/certify-native-lock.cjs` checks the operating system's state from the host, independently of what the agent reports. Three consecutive runs: all checks passed.

| Check | Result |
| --- | --- |
| The agent is the Device Owner (`dumpsys device_policy`) | Passed |
| A secure credential exists: the test PIN verifies (`locksettings verify`) | Passed |
| The device starts unlocked (`isKeyguardShowing=false`) | Passed |
| The agent calls `DevicePolicyManager.lockNow()` as Device Owner (instrumentation test, not skipped) | Passed |
| Android itself reports the keyguard showing afterwards (`dumpsys window`), screen asleep or dozing (`dumpsys power`) | Passed |
| The agent's evidence: lockNow, DEVICE_OWNER, admin active, secure credential, locked | Passed |
| The existing credential is unchanged: the same PIN still verifies after the lock | Passed |

No PIN reset, wipe or format: `NoDestructiveCallsTest` scans the agent's sources for `resetPassword`, `wipeData`, `wipeDevice`, password-quality and related calls (none found) and checks that the only declared device-admin policy is `force-lock`. The agent has no code path that changes the credential.

Notes:
- On this headless emulator, typing into the keyguard over adb does not reach it. To leave the emulator usable, the harness clears and re-sets its own test PIN on the emulator after every measurement is taken. It never does this on a physical device, where the owner unlocks by hand.
- An earlier run that applied `DISALLOW_DEBUGGING_FEATURES` switched USB debugging off and took the emulator's adb connection down; that restriction is now only exercised on request.
- Not covered here: the signed R7 round trip (the emulator has no secure hardware and cannot enroll), a physical Device Owner phone, Factory Reset Protection.
