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
