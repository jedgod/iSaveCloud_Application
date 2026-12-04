# Test plan

## Unit tests
- BYOD rejects full-device lock, locate, Lost Mode, reset hardening, and erase.
- Corporate Apple Lost Mode requires supervised ADE enrollment.
- Android Lost Mode/reset hardening requires an eligible fully managed/dedicated enrollment.
- Risk score >= 80 blocks high-risk actions, with the existing policy exception for disabling Lost Mode.
- Entitlement is checked at request time and dispatch time.
- Tenant-scoped device lookup rejects cross-tenant identifiers.
- Idempotency returns the existing action instead of creating a duplicate.
- Erase request requires exact phrase and second approver distinct from requester.
- Second approver requires a recent step-up authentication event.
- A queued command remains QUEUED/SENT until a verified provider/device response.
- Duplicate provider callbacks are idempotent.

## Integration tests
- Apple MDM response signature and command UUID are validated before result handler invocation.
- Android Pub/Sub authenticity and provider state are verified before result handler invocation.
- BullMQ retry/outbox behavior survives worker crash between DB commit and provider dispatch.
- Entitlement removal between queue and send prevents dispatch.
- Enrollment removal or risk-score increase between queue and send prevents dispatch.
- Provider capability changes between queue and send prevent dispatch.
- Erase approval and outbox enqueue are atomic/idempotent.

## Real-device tests
Use the existing R2 certification runner in staging only. Test all four device classes. Do not use production accounts or personal devices for destructive test cases.
