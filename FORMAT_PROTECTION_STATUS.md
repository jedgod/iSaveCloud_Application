# iSaveCloud format/wipe protection implementation

Implemented:

- Authenticated, owner-scoped status, activation, and deactivation API routes
- Idempotent activation requests and sanitized API failures
- Enrollment gating for Android Device Owner and supervised Apple MDM
- `policy_pending` lifecycle that cannot become active from a UI request
- Fresh timestamp and one-time nonce checks on device acknowledgements
- Timing-safe HMAC acknowledgement verification bootstrap
- Biometric activation from the existing mobile device-card design
- Android DeviceAdminReceiver and Device Owner restriction manager
- iOS supervised-MDM restriction profile template
- Provisioning and security-boundary documentation

Production deployment requirements:

- Set and rotate `DEVICE_AGENT_ACK_SECRET`; replace it with hardware-backed
  asymmetric device signatures before broad deployment.
- Build a durable Android policy queue and authenticated wake/command channel.
- Configure Apple supervision, Automated Device Enrollment, APNs MDM, signed
  profiles, check-in parsing, and durable command handling.
- Record complete audit events and retention policy.
- Require removal acknowledgement before changing `suspended` to `removed`.
- Test on enrolled physical Android and Apple devices.

The implementation intentionally does not claim protection is active until a
fresh, signed device acknowledgement is verified by the API.
