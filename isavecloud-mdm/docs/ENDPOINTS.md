# Endpoint contract

Base path `/api/mdm`. Two kinds of caller, two kinds of authentication. They never mix.

## 1. User API (dashboard, mobile app)

Authenticated with the iSaveCloud access token (`Authorization: Bearer …`). The service resolves the user, session, tenant and step-up state from the platform database. **Nothing identifying is read from the body or from `x-tenant-id` / `x-user-id` headers.** Cookie sessions are turned into bearer tokens by the web app's gateway (`apps/web/app/api/mdm/[...path]`), which only forwards the paths below.

| Method | Path | Notes |
|---|---|---|
| GET | `/devices`, `/devices/:id` | Your devices only. Capabilities per command (`available`, `blocked_byod`, `enrollment_required`, `stale`, …) and recent commands/audit. No tokens, no provider state. |
| GET | `/commands?deviceId=` | Your commands. |
| POST | `/commands` | `{deviceId, type, params?, recoveryCaseId?, confirmation?}` + optional `Idempotency-Key` and `x-current-device-id` (the requesting device; lock/lost mode/restart/erase/play sound against it is refused `SAME_DEVICE_RESTRICTED`; HIGH/CRITICAL on a high-risk account is `HIGH_RISK_REVIEW`). HIGH/CRITICAL need a recent step-up. Returns the command (`QUEUED` or `AWAITING_APPROVAL`). |
| GET | `/commands/pending-approval` | Commands waiting for you as an approver (send `x-mdm-tenant` for someone else's account you are a member of). |
| POST | `/commands/:id/approval` | `{approved, reason?}`. Different member, fresh step-up. |
| POST | `/commands/:id/cancel` | Only before it is sent. |
| GET | `/entitlements` | Plan, lapsed flag, device limit, features. |
| GET | `/consent?kind=PERSONAL\|COMPANY` | Current disclosure text and version. |
| POST | `/enrollments/apple` | Step-up. `{platform, ownership, enrollmentType, consentVersion?, managedAppleId?}` → one-time `profileUrl`. |
| POST | `/android/enrollments` | Step-up. `{ownership, enrollmentType, consentVersion?}` → `qrCode`, `enrollmentToken`. |
| POST | `/android/enterprise/signup`, `/android/enterprise/complete` | Step-up. Bind a Google enterprise to the account. |
| GET/POST/DELETE | `/members` | Owner manages approvers. Step-up on writes. |
| GET | `/health` | Public liveness; no tenant data. Also `credentialsOk`, `credentials` (kind, expiry date, level) and `credentialsCheckedAt` for provider credential expiry; never certificate or key contents. |

Errors use stable `code`s: `STEP_UP_REQUIRED`, `PLAN_UPGRADE_REQUIRED` (402), `DEVICE_LIMIT_REACHED` (402), `SUBSCRIPTION_INACTIVE`, `CONSENT_REQUIRED`, `CAPABILITY_*` (409), `OWNERSHIP_DISPUTED`, `CONFIRMATION_REQUIRED`, `SELF_APPROVAL`, `ANDROID_ENTERPRISE_NOT_BOUND`, `APPLE_MDM_NOT_PROVISIONED`.

## 2. Device and provider protocol (never through the web app)

Authenticated by the device's or provider's own credential, not a user token. These URLs are given to Apple and Google, so `PUBLIC_MDM_BASE_URL` must reach this service directly over HTTPS.

| Method | Path | Authentication |
|---|---|---|
| GET | `/apple/enroll/:token` | One-time, expiring token; returns the `.mobileconfig` (no-store). |
| PUT/POST | `/apple/checkin` (`application/x-apple-aspen-mdm-checkin`) | `Mdm-Signature`: CMS signature over the exact body by the device identity certificate, which must chain to the identity CA and match the pinned fingerprint; identifier and topic bound. |
| PUT/POST | `/apple/connect` (`application/x-apple-aspen-mdm`) | Same. Reports the previous result (or `Idle`) and receives the next command. |
| POST | `/android/events` | Pub/Sub push: Google-signed OIDC token, audience and service account checked; at-least-once delivery is de-duplicated by message id. |

## 3. Service-to-service (MDM ↔ API)

* MDM → API: `POST /api/internal/mdm/events` with `x-mdm-timestamp`, `x-mdm-nonce`, `x-mdm-signature` = HMAC-SHA256(`MDM_SERVICE_SECRET`, `ts.nonce.sha256(body)`). Topics: `recovery.command_result`, `device.trust`. Skew > 5 minutes, reused nonces and duplicate event keys are refused.
* API → MDM: `POST /api/mdm/commands` with the user's own bearer token (`apps/api/src/routes/mdm-bridge.js#requestMdmLostMode`).
