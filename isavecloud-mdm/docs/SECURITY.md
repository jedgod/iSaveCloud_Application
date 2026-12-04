# Security and privacy controls

Each control states **where it is enforced** and **which test proves it**. Controls that only real provisioning or devices can prove are in `RELEASE_CERTIFICATION.md`, not here.

## Identity and tenancy
1. **User tokens are verified, never trusted.** HMAC token check, then a live session, account and suspension check on every request (`platform-auth.ts`; `security.e2e` › authentication). Plan and role in a token are ignored.
2. **Tenant comes from the session.** Headers/bodies naming a tenant or user are ignored. An approver can act in another account only with an existing membership row (`x-mdm-tenant`).
3. **Isolation is enforced by PostgreSQL.** Every request runs in a transaction that sets `app.tenant_id`; row-level security (`FORCE`) hides and refuses other tenants' rows even if application code forgets a `WHERE` (`db.spec` › tenant isolation).
4. **Object-level authorization.** Devices and commands are matched on tenant **and** owning user; another account's object is a 404 (`security.e2e` › IDOR).
5. **Strict input validation.** Ids, enums and parameters are validated before they reach a query. A missing/non-string id can never become "no filter" (`validation.ts`; `security.e2e` › command abuse cases).

## Device and provider protocols
6. **Apple**: TLS required; strict content types; plist size/depth/DTD limits (XXE and entity expansion refused); `Mdm-Signature` verified over the raw body; certificate must chain to the identity CA, be in date and match the **pinned** fingerprint; UDID and topic bound; enrollment link one-time and expiring (`mdm-signature.spec`, `plist.spec`, `apple.e2e` › device protocol authentication).
7. **Android**: Pub/Sub push needs Google's OIDC token for the right audience and service account; messages de-duplicated; a device is accepted only with a valid, unused enrollment session; ownership and management mode claimed at enrollment must match what the provider reports (`android.e2e`).
8. **Provider success is never assumed.** APNs `200` only wakes the device. A command is `ACKNOWLEDGED` only after the device/provider result; terminal states are final (a trigger enforces it), so replays and late results are ignored (`apple.e2e`, `db.spec`).

## Secrets and data
9. **No secrets in the database or logs.** Certificates, keys, ADE token and service-account JSON are secret references resolved at use time (Secret Manager / mounted file; `env://` refused in production). Push token, PushMagic and unlock token are AES-256-GCM envelope-encrypted with rotation support; API responses and the audit trail are redacted (`platform.spec`, `apple.e2e`).
10. **Audit is append-only and hash-chained** per tenant; tampering is detected at the exact event (`db.spec`). Audit rows are written in the same transaction as the change.
11. **Production refuses unsafe configuration** and lists every problem at once (`production-config.ts`; `platform.spec`).

## Destructive actions
12. High-risk commands need a recent step-up. Erase also needs a typed confirmation, a plan that includes it, and a **different** tenant member's approval with a fresh step-up; the database refuses self-approval. Commands expire (30 minutes for erase) so a stale action never fires late.
13. **Re-checked at execution time**: subscription, account state, capability. A downgrade, suspension or lost verification between queueing and sending stops the command (`apple.e2e`, `security.e2e`).
14. An open ownership dispute freezes remote commands on that device (same rule as the platform's own command policy).

## BYOD privacy (database + application)
15. A personally owned device **cannot** be locked, located, put in Lost Mode, restarted or erased, and cannot be marked supervised (`capabilities.ts`, DB `CHECK`, `*.e2e` BYOD suites). Offered actions are inventory refresh and removal of managed/work data only.
16. Minimal data: personal devices report only model, OS version and supervision; serial numbers, unlock tokens, apps, network, memory and location are never stored. Android status reporting is configured off for those fields.
17. A personal enrollment session cannot exist without consent recorded against the current disclosure version (DB `CHECK`); the profile states what is and is not managed, and the person can always remove it.

## Known limits (not hidden)
* The factory-reset restriction on company Android devices is a device-owner control, **not** theft-proof; recovery mode, OEM tools and hardware resets can bypass it. The product must not claim otherwise.
* If the service's database login owns the tables, it could disable row-level security. Production should use a non-owner login in the `mdm_app` role.
* A hard `DELETE` of a user cascades into MDM data and is blocked by audit immutability unless run inside a retention purge (`mdm.retention_purge`). The platform soft-deletes accounts; deletion must go through the offboarding procedure in `RUNBOOK.md`.
* The one-time-use and expiry guarantees of enrollment links rely on TLS and on the link not being shared.
