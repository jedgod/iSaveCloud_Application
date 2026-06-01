# Device Agent

This app family performs device-side enforcement that the web dashboard and backend cannot do alone.

## Targets

- `android/`: Device Owner + DevicePolicyManager + FCM command execution.
- `ios/`: MDM enrollment and APNs command workflow.
- `windows/`: background service for lock/compliance operations.
- `macos/`: agent process for lock/compliance operations.
- `linux/`: daemon for compliance and telemetry.

## Flow

1. Dashboard issues command.
2. Backend stores command and dispatches via FCM/APNs/MDM.
3. Agent receives command and enforces locally.
4. Agent posts command status and heartbeat back to backend.
