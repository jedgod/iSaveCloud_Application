# Integrated Lost Mode, Proximity Security and Subscription Policy: implementation status

Specification: "Integrated Lost Mode, Proximity Security & Subscription Policy", 4 December 2026.
Status: **Phases 1 to 4 are implemented and tested. The migration has NOT been applied to any shared database.**

## Product decisions taken during implementation (5 December 2026)

| Question | Decision |
| --- | --- |
| Section 2 and section 7.2 disagree on device limits | **Section 2 wins.** Free 1 device / 1 case / 0.5 GB, Basic 2 / 2, Pro 3 / 3, Enterprise unlimited. Prices unchanged. |
| Who gets the 15-day trial | **Everyone, now.** The migration shortens every current trial to 15 days from its own start. Accounts already past 15 days are suspended as soon as it runs. |
| Enterprise organizations | **Account scope now, organizations later.** There is no organization model, so cross-account management is denied by default. |

## What is implemented

| Spec section | Where | Notes |
| --- | --- | --- |
| 2, plan limits | `apps/api/src/billing/plan-limits.js` | The single source on the server. The catalog, reconciliation, entitlements, `/me/entitlements`, storage and signup all read it. The web catalog and checkout text are updated to match. |
| 3.1, same physical device | `src/lost-mode/physical-identity.cjs`, `src/lib/same-device.js` | Two registrations count as the same handset when they share any one of: device id, IMEI/serial/EID hash, installation id, registration fingerprint, or hardware key. Applies to the new Lost Mode endpoints, `/devices/:id/commands`, the recovery-case Lost Mode route and `/devices/:id/lock`. |
| 3.2, ownership | `src/lost-mode/policy.cjs` | The target and the initiating device must both belong to the signed-in account. The decision is re-evaluated at activation. |
| 4, proximity | `src/lost-mode/proximity.cjs`, `geo.cjs` | Uses one shared Haversine function and a conservative lower bound (`D - accuracy1 - accuracy2`). A pass needs the lower bound strictly above the threshold.<br>Defaults are 5 minutes freshness and 100 m accuracy. IP-derived, stale, future-dated, coarse or missing fixes cannot pass.<br>An offline target is reported as last known, with its timestamp. |
| 4.1, plan thresholds | `src/lost-mode/entitlements.cjs`, `PUT /lost-mode/policy` | Free and Basic are fixed at 5 miles. Pro and Enterprise can choose 5 to 10 miles, never below 5. |
| 5, desktop as control center | `POST /devices/:id/lost-mode/authorize` and `/activate` | Activation needs MFA step-up within 5 minutes, explicit confirmation and an `Idempotency-Key`. It dispatches only through the R7 queue. |
| 6, stolen reports | `POST /recovery/stolen-reports` | Same handler as `/recovery/report`, with the type fixed to STOLEN. No proximity rule applies, so a nearby theft can always be reported. |
| 7.1, trial | `src/subscriptions/trial-lifecycle.js`, `src/lib/trial-access.js` | 15 days by default. 20 days only through an approved, open `trial_campaigns` row, passed as `trialCampaign` at signup.<br>Expiry uses the stored `trial_expires_at`. After expiry the existing write gate suspends services; sign-in, billing and records stay available.<br>The signup page now discloses this. |
| 8.2, API | `src/lost-mode/router.cjs` | Also provides `GET /devices/:id/lost-mode/status` and `GET /subscriptions/entitlements`. |
| 9, data and audit | migration `20261211_lost_mode_subscription_policy.sql` | Every authorize and activate decision is stored in `lost_mode_authorization_decisions` (append-only) and in the tamper-evident `r7.audit_chain`. Stored location data is metadata only; the initiator's fix goes to `device_location_observations`. |
| 10, outcomes | `policy.cjs`, `service.cjs` | The outcomes are APPROVED, REQUIRES_VERIFICATION and BLOCKED. Users see safe reasons only; the matched identity signal and the risk score are not shown.<br>Status reports QUEUED, DELIVERED, EXECUTED and VERIFIED separately. `lostModeActive` is true only when the status is VERIFIED. |

### How a decision is made

**BLOCKED** (no extra verification can lift these): not signed in, account restricted, not the owner, initiating device missing or not the owner's, same physical device, plan suspended, device beyond the plan's tracking limit, disputed ownership, or the platform cannot do it.

**REQUIRES_VERIFICATION** lists exactly what is still needed:
- always: MFA step-up and explicit confirmation;
- a theft reason as well, when the devices are within the threshold, the location is uncertain or unreliable, or (Pro/Enterprise) the risk signal is elevated.

A nearby theft is therefore never refused automatically.

### What carries out Lost Mode

| Provider | What happens |
| --- | --- |
| `android_device_owner_agent` | Activation queues `ANDROID_DEVICE_OWNER_LOCK` through R7. This locks the screen; this platform shows no Lost Mode message. |
| `tenant_mdm` | Activation answers `409 LOST_MODE_VIA_RECOVERY_CASE`. MDM Lost Mode belongs to a recovery case (`/recovery/cases/:id/lost-mode`). |
| Neither | BLOCKED with `LOST_MODE_UNSUPPORTED_ON_TARGET`. Lost Mode is never reported as supported when it isn't. |

## Not done yet

1. **Apply the migration.** Rehearse it on a copy of the development database first, then take a backup and get approval before applying it anywhere shared.
   - Until it runs, the decision record falls back to `device_audit_logs`, and Free storage is stored as 1 GB because the column is still INTEGER.
   - Running it shortens every current trial. Accounts more than 15 days into their trial are suspended immediately.
2. **Organizations (Enterprise).** Organization-wide scope, roles and an admin proximity policy need an organization and membership model.
3. **Binding the initiating device to the session.** Today the initiator is named by `initiatorDeviceId` or `x-current-device-id` and must be owned by the account.
   - A stolen session can therefore name any of the owner's devices. MFA step-up within 5 minutes is still required for every activation.
   - Binding through an R6-signed request is the next step.
4. **Clients.** The web Dashboard, mobile and desktop apps do not call the new endpoints yet. They still use `/devices/:id/commands` and the recovery-case route, which now share the physical-device rule but not the proximity check.
5. **Tenant MDM Lost Mode through `/activate`.** This currently returns 409 with the recovery-case path.
6. **Stripe.** The codebase has only RevenueCat. Its reconciliation re-reads provider state, so replayed or out-of-order webhooks cannot restore a lapsed plan; this was already covered by `v81-billing-hardening`.
7. **Trial reminders before expiry** (section 7.1) are not built.
8. **Field testing** of the 5-mile, 5-minute and 100 m defaults (section 13).

## Tests

| Suite | Result |
| --- | --- |
| `test/lost-mode-proximity.unit.test.js` | 22 passed |
| `test/lost-mode-policy.unit.test.js` | passed |
| `test/trial-lifecycle.unit.test.js` | passed |
| `test/lost-mode-policy.integration.test.js` | 15 passed |
| Combined run with `r7-policy.unit` and `route-step-up` | 121 passed, 0 failed |
| `v81-billing-hardening` | 17 passed (one expectation moved from 25 to 3 Pro devices) |
| `v81-entitlements`, `billing-reconcile.unit` | passed |
| `migrations-encoding`, `r7-push-wake.unit` | 30 passed |
| `v82-recovery-authorization`, `v117-cross-account-authz` | The same 14 legacy failures as before this change (12 in v82 alone, measured with and without the change). No new failures. |

The integration test runs the real migration, routes, service, R7 queue and audit chain on a throwaway PostgreSQL database. It needs a role that may create databases:

```
cd apps/api
ADMIN_WORKSPACE_TEST_DATABASE_URL=<postgres URL whose role can CREATE DATABASE> npx jest test/lost-mode-policy.integration.test.js
```

## Migration rehearsal

20261211 (with 20261212 after it) passed a disposable-database rehearsal on a copy of the local dev data, 5 Dec 2026. See `docs/releases/migration-rehearsal/2026-12-05-20261211-20261212.md`. The 20261211 rollback restores trial dates but not the storage column type or the lowered limits; a full revert is a restore from the pre-migration backup (the restore drill passed). Repeat on a staging or production backup before a shared deployment.
