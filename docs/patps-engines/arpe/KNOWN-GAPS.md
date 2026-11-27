# Known gaps — not production complete

- Ports are contracts; real adapters are not included.
- Enrollment challenge persistence, expiry, nonce and atomic transaction/outbox must be implemented.
- Agent/MDM signal signatures and replay checks must be enforced before `reportSignal`.
- Trust state, credential revocation, backup retention and audit must be transactionally coordinated.
- Android code requires an existing DPC, DeviceAdminReceiver and managed provisioning.
- Apple implementation is an MDM contract, not a working MDM server/APNs service.
- Platform policy acknowledgement/receipt endpoint must transition queued policy to applied/failed.
- Reset detection is probabilistic and platform-dependent.
- Recovery returns REENROLLMENT_PENDING; only verified platform acknowledgement may restore MANAGED_ACTIVE.
- Physical-device and independent security testing remain mandatory.
