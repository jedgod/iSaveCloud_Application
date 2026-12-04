# Device test report: R6 agent enrollment (physical device)

Date: 2026-12-03. Scope: enrollment and signed requests only. **No lock was attempted. Native locking is not validated.**

## Setup
- Device: Samsung SM-A037U, Android 13 (SDK 33), physical, serial selected explicitly. Owner consent confirmed by the user before the test. Nothing was reset, locked or wiped.
- App: `com.isavecloud.agent` 0.1.0, **debug-signed**, signing certificate SHA-256 `15475894f0bd03556601869a20016418f3e69c9ab1831c8e26617f36b689cedd`, registered on the test server as an explicit test identity. This is not a release identity; a release-signed build has not been tested.
- Server: a throwaway PostgreSQL database and a separate server process on this machine (port 4112, not the development API), with a dedicated test user and test device record, reached over `adb reverse`. The attestation roots were the two certificates in the machine's configured roots file; the server verifier accepted the device's chain against them. I did not compare that file with Google's published list.
- Authorization: issued through `POST /device-agent/enrollment/authorize` as the test user (recent authentication), entered on the phone, never written to a report.

## Results

| Step | Result |
| --- | --- |
| Device, package and signing digest: installed APK equals the built APK; registry holds exactly that package and digest | Passed |
| Enrollment with the real hardware-backed key and real attestation chain, no `Authorization` header | Passed. Key protection reported by the device: TRUSTED_ENVIRONMENT (not StrongBox) |
| Server side: active key from the approved application, bound to the device owner, authorization for this device and application issued to that owner and consumed, audit entries, fingerprint and evidence hash recorded | Passed (10 checks) |
| Signed `commands/pull` from the app with no account token | Passed: "The server accepted the signed request", 1 verified request recorded |
| Application revoked, then the same button | Refused: 403 `DEVICE_NOT_ENROLLED`; application and key both revoked in the database |

The first run of the server check failed one item (no verified signed request yet), as expected before the button was pressed; the later run passed.

## Not shown
- Release-signed identity, StrongBox, a locked-screen or reboot scenario.
- The authorization-code hash comparison (the harness supports it with `AGENT_AUTH_CODE`; the code was not retained). The server verifier itself requires the attestation challenge to equal the authorization.
- The in-flight revocation window was not measured; it is documented in `HARDWARE-KEY-SIGNING.md`.
- Native lock, Device Owner management, and verified lock evidence.

## Cleanup
The agent was uninstalled from the phone, the `adb reverse` rule removed, the test server stopped and the throwaway database dropped. Sanitized harness output is in `apps/device-agent/certification/evidence/` (git-ignored).

## Harness fixes found by this run
`adb devices` output on Windows carried carriage returns, so the attached-device check failed on the first of two devices; fixed. The roots check now reads the roots and counts certificates instead of only checking that a variable is set.

# Physical native lock: LG LM-X320 (Android 10)

Date: 2026-12-03. Owner's authorization and reset consent confirmed by the user beforehand. **No factory reset was needed and nothing was erased:** the phone had no accounts and one user, so `adb shell dpm set-device-owner com.isavecloud.agent/.DeviceAdminReceiverImpl` provisioned the debug-signed agent as Device Owner directly. Verified boot green, bootloader locked.

Hardening (instrumentation on the phone, `ANDROID_SERIAL` set, `-PallowPhysicalDevice=true`): 11 tests, 0 failed, 2 skipped (the live-server enrollment test, and the not-Device-Owner test). Each restriction alone and all together were set, read back from Android and removed. `DISALLOW_DEBUGGING_FEATURES` was not applied (it switches USB debugging off). The phone also produced a real hardware attestation chain with the authorization code as challenge (Android 10 reports the level only as UNKNOWN_SECURE).

Native lock (`certify-native-lock.cjs`, owner present, the PIN never given to the harness):

| Check | Result |
| --- | --- |
| Agent is Device Owner | Passed |
| A secure credential exists (Android 10 refuses `locksettings get-disabled` without it; the agent's `isDeviceSecure` is true) | Passed |
| Starts unlocked; after `lockNow()` Android's own keyguard is showing (`dumpsys window policy`) | Passed |
| Agent evidence: lockNow, DEVICE_OWNER, admin active, secure credential, locked | Passed |
| The owner unlocked the phone by hand with the existing PIN (credential unchanged) | Passed |

The screen-power check reported "Awake" (the keyguard was showing; the owner was handling the phone), so the lock is shown by the keyguard state, not by the screen turning off. Not yet done on this phone: the signed R7 round trip (enrollment against a test server, signed command, server verdict, audit). Factory Reset Protection is not supported on Android 10.
