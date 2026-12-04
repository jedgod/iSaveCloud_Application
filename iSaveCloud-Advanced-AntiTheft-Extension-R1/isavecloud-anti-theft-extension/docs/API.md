# Remote Protection API contract

Mount behind the existing R2 authenticated tenant API. All IDs are tenant-scoped.

## Request an action

`POST /mdm/devices/:deviceId/actions`

```json
{
  "action": "LOCK",
  "idempotencyKey": "client-generated-unique-key-0001",
  "reason": "Device reported missing by its registered owner"
}
```

Allowed `action` values: `LOCK`, `ENABLE_LOST_MODE`, `DISABLE_LOST_MODE`, `REQUEST_LOCATION`, `PLAY_ALARM`, `APPLY_RESET_HARDENING`, `ERASE_DEVICE`.

The response is an action record with `QUEUED`, `AWAITING_APPROVAL`, or a rejection. `QUEUED` is not execution success.

## Erase request

Same endpoint with `action: ERASE_DEVICE` and exact `confirmationPhrase: ERASE COMPANY DEVICE`. It creates an `AWAITING_APPROVAL` record and does not dispatch.

## Second-person erase approval

`POST /mdm/actions/:actionId/approve-erase`

```json
{ "confirmationPhrase": "ERASE COMPANY DEVICE" }
```

The second approver must be a different authorized administrator and have recent step-up authentication. The repository must atomically compare-and-set the record from `AWAITING_APPROVAL` to an approved/queued state to prevent duplicate approvals. Queue dispatch must be idempotent by `actionId`.

## Status

Use the existing R2 command-status endpoint. Only a verified Apple MDM command response or authenticated Android provider state/result may transition the record to `ACKNOWLEDGED` or `FAILED`.

## Required HTTP controls

- Existing authentication and tenant context.
- RBAC based on the existing organization roles.
- Step-up MFA for erase approval and any configured high-risk action.
- CSRF protection if browser cookies authenticate the request.
- Rate limits and idempotency.
- Server-side device/tenant lookup; never accept ownership or capabilities from the client.

## Open a missing-device recovery case

`POST /mdm/devices/:deviceId/missing-case`

```json
{ "reason": "Device reported stolen; case opened by registered owner" }
```

This creates/reuses a recovery case and snapshots metadata for existing iSaveCloud backup recovery points. It does not extract private data from the handset or automatically dispatch lock/locate/erase commands. Those commands require separate authorization and capability checks.
