# Android Device Agent

Security capabilities expected:

- Device Owner / DevicePolicyManager operations
- Remote lock (`lockNow()`)
- Factory-reset protection policy hooks
- Lost mode routines
- FCM command listener
- Heartbeat submission (`/device-agent/heartbeat`)
- Command status updates (`/device-agent/command-status`)
- Root/tamper/network monitoring

This folder contains starter code snippets for receiver and command handling.

## Remote lock (LOCK_DEVICE) on Android

Source for the lock path: `DeviceProtectionController` (Android's own `DevicePolicyManager.lockNow()`, then reads what Android reports),
`DeviceCommandDispatcher` (signed R7 pull, lock, signed receipt, signed evidence) and the `SignedAgentApi` interface.

- Whole-device lock needs the agent to be Device Owner (fully managed) or an active device administrator with `force-lock`.
  A work-profile owner can lock only the work profile, and the evidence says so.
- Without a secure lock credential Android only turns the screen off. The evidence reports it and the server will not verify the lock.
- The server marks a lock verified only from this signed evidence (`POST /api/v1/r7/agent/commands/:id/result`), after the command was acknowledged.
  An acknowledgement alone is never treated as a lock.

Status: this source has not been compiled or run on a device. This folder has no Gradle project, and the Android Keystore (R6) implementation
of `SignedAgentApi` is not here. The release test is a real managed device that shows the lock screen after an approved automation.

## Build and test

Requires JDK 17 or newer (JDK 21 used) and the Android SDK (platform 35, build tools). Set `ANDROID_HOME`.

    cd apps/device-agent/android
    ./gradlew :app:assembleDebug :app:testDebugUnitTest      # debug APK and local unit tests
    ./gradlew :app:connectedDebugAndroidTest                 # instrumentation tests; needs a device or emulator

Gradle 8.14.3 (wrapper), Android Gradle Plugin 8.9.2, Kotlin 2.0.21 configured, minSdk 26, compile/target SDK 35.
Last verified: debug build succeeds, the 7 local unit tests pass, and the 2 instrumentation tests pass on an Android 16 emulator and on a
Samsung SM-A037U (Android 13). Those tests never call `lockNow()`: the agent has no admin authority there, and they check that it refuses to lock and says so.
Set `ANDROID_SERIAL` to choose which connected device `connectedDebugAndroidTest` uses; with several attached it runs on all of them.
The physical-device lock test on a fully managed (Device Owner) phone is a separate gate and has not been run.

## Request signing (R6)

Source: `app/src/main/kotlin/com/isavecloud/agent/r6/`. It reproduces the server's canonical message byte for byte (shared vectors in
`apps/device-agent/test-vectors/`). See `docs/releases/verified-android-lock/HARDWARE-KEY-SIGNING.md` for the protocol, what is verified and what is not.

Instrumentation tests must name the device: `ANDROID_SERIAL=<serial> ./gradlew :app:connectedDebugAndroidTest`. A physical device also needs
`-PallowPhysicalDevice=true`.
