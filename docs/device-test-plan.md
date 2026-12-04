# Real-device test plan and first results (Android)

## What was run on 2026-11-22 (read-only adb checks, no app interaction)
Device: Samsung SM-A037U, Android 13, storage encrypted (`ro.crypto.state=encrypted`), security patch level 2025-07-01 (about 17 months old: a device-side finding, not an app finding). App: `com.isavecloud.mobile` 1.1.0 (versionCode 1, minSdk 24, targetSdk 36), installed 2026-08-01, last updated 2026-08-02.

| Check | Result | Meaning |
|---|---|---|
| `DEBUGGABLE` flag | **set** | This is a development build. `adb run-as` reads the app's private files (it listed `app_bridgeless_dev_js_split_bundles`). A store/release build must not be debuggable; verify on the release artifact |
| `ALLOW_BACKUP` flag | **set** | App data could be copied by `adb backup`/cloud backup. **Fixed in source**: `allowBackup="false"` in `android/app/src/main/AndroidManifest.xml` (needs a rebuild and reinstall to take effect) |
| `SYSTEM_ALERT_WINDOW` requested | **yes** | Overlay permission enables tap-jacking. No app code uses overlays (searched). **Removed from the main manifest** (the debug manifest keeps it for dev tooling); needs rebuild |
| Dangerous permissions granted | camera, fine and coarse location, notifications | Matches the product (device location, ownership photos, push approvals). Background location is **not** requested |
| Biometric | `USE_BIOMETRIC` / `USE_FINGERPRINT` declared | Needs the functional test below |
| Exported components | `MainActivity` (launcher), `ISaveCloudDeviceAdminReceiver` (guarded by `BIND_DEVICE_ADMIN`), `BootCompletedReceiver` | The boot receiver is exported but only acts when `action == BOOT_COMPLETED` and lost mode is already enabled, so a spoofed broadcast cannot enable lost mode. Consider `exported=false` after testing it still fires on boot |
| Cleartext traffic | allowed only in the debug manifest (`usesCleartextTraffic=true` in `src/debug`) | Confirm the release build refuses `http://` |

**Not verified by these checks:** that the new manifest builds and runs (no rebuild was performed: Gradle build time and device state), anything inside the app UI.

## Functional security tests still to run by hand on a RELEASE build
Use a throwaway account on a staging API, never production data.
1. **Sign-in and session storage**: sign in; kill and reopen the app; session restored from the OS secure store; sign out clears it; `adb shell run-as` must fail on the release build.
2. **Biometric / device-credential gate** (if enabled): app resumes locked after background timeout; biometric cancel keeps data hidden; enrolling a new fingerprint invalidates the key where the design says so.
3. **Step-up**: destructive action (delete device, restore backup, delete account request) shows the prompt; wrong password/code refused; replayed TOTP refused; five wrong codes lock step-up for 15 minutes (`429 STEP_UP_LOCKED`).
4. **Push-MFA approval**: login on web triggers a push; approve and deny; expired challenge; push shows the requesting device and IP; a second approval of the same challenge is refused.
5. **Remote commands** (highest impact): lock, freeze, wipe from the web while the device is online and offline; the command is signed/authorized, runs once, is audited, and cannot be replayed or sent by another user; device admin permission prompts and revocation behave.
6. **Lost mode** after reboot (the boot receiver) and after force-stop.
7. **Network**: airplane mode, captive portal, TLS to a host with a wrong certificate (must fail), proxy interception (expect failure if pinning is added; currently there is **no certificate pinning**).
8. **Uploads**: photo/document upload from camera and gallery; an EICAR test file must be refused (staging API with `MALWARE_SCAN_MODE=clamd`).
9. **Screen capture / recents**: sensitive screens hidden in recents if the design requires it.
10. **Permissions**: deny location and camera; the app degrades with a clear message.
Record for each: build id, device model/OS, steps, result, screenshot, defect id.

## iOS
No iOS device or simulator was available. The same list applies; iOS also needs Keychain accessibility class, Face ID usage description, background modes and App Store privacy label review.

## Expo web
Run in Chrome and Safari against staging: cookie session (HttpOnly refresh cookie, `X-Session-Mode: cookie`), reload restore, logout with CSRF token, expired-session redirect. API level and unit tests exist (`cookie-session.integration.test.js`, `web-session-mode.test.ts`); a real Expo web browser run does not.
