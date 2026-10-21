# Format/wipe protection security model

- The mobile UI is not authoritative.
- Activation requires authenticated ownership and a unique idempotency key.
- Android requires verified Device Owner enrollment; iOS requires supervised,
  non-removable MDM enrollment.
- Activation creates `policy_pending`, never `active`.
- A device acknowledgement must contain a fresh timestamp and one-time nonce.
- The API validates its HMAC proof with `DEVICE_AGENT_ACK_SECRET` using a
  timing-safe comparison. Production should replace this bootstrap mechanism
  with a registered hardware-backed device public key and asymmetric signature.
- Only a verified acknowledgement can transition a policy to `active`.
- Removal transitions to `suspended` until the agent acknowledges removal.

Required production work includes a durable policy queue, Android wake channel,
Apple APNs/MDM check-in service, signed profiles, audit retention, key rotation,
and physical-device verification tests.
