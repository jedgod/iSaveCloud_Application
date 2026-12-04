# BullMQ worker integration requirements

The worker that consumes a remote action must:

1. Load the action by `(tenantId, actionId)`.
2. Return without dispatch if the action is already sent, acknowledged, failed, expired, or cancelled.
3. Re-fetch the device by `(tenantId, deviceId)`.
4. Call `RemoteActionDispatchAuthorizationService.authorize()` immediately before provider dispatch.
5. Re-check the current subscription entitlement at send time.
6. Verify the provider's current capability and enrollment state.
7. Use the existing transactional outbox and idempotent command dispatcher.
8. Persist `SENT` only when the provider dispatch contract says it was actually sent; APNs accepted/wake-up is not a device command acknowledgment.
9. Complete only through the authenticated provider/device result handler.
10. On policy failure, mark the command rejected/expired with a safe reason code and append to the tamper-evident audit chain.

For erase, require an atomic repository transition and idempotent queue key before sending. A crash between approval and enqueue must be recoverable from the outbox; do not create an untracked erase dispatch.

Do not treat `factoryResetDisabled`, Android EFRP, iOS erase restrictions, or Activation Lock as equivalent controls. Implement them through their distinct provider policy/configuration flows and report the provider/device-reported state accurately.
