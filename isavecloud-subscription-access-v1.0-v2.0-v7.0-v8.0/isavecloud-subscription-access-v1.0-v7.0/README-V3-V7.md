# iSaveCloud Subscription Access Control v3.0–v7.0

This **additive integration source pack** includes v1.0–v2.0 plus v3.0–v7.0 modules. It is **not production-certified**. No actual iSaveCloud application source or billing credentials were provided.

## Modules
- v3: versioned policy catalog and strict entitlement resolution
- v4: tenant-scoped storage reservations, accounting and finalize hooks
- v5: recovery authorization; same-device lock/wipe prohibited; ownership evidence available after expiry
- v6: tenant membership, seat limits and last-owner protection
- v7: unified preflight entitlement gateway and security policy tests

## Critical integration contracts
1. Replace all example plans/quotas with approved commercial entitlements; keep catalog history and provider price mappings server-only.
2. Map `Organization`, `OrganizationMember`, `RegisteredDevice`, `StorageObject` and `Subscription` to **existing** tables, not duplicate user/tenant stores.
3. Enforce authenticated server sessions, tenant identity, member roles and MFA step-up in the actual API; never trust a client role or tenant ID.
4. Storage `finalizeStorage` must only be invoked by a trusted server after object-store HEAD verification, encrypted upload completion, ownership checks, and exact byte validation. Implement object deletion and reconciliation workers. Reservations expire after 15 minutes; run a sweeper and reconcile orphaned objects.
5. Recovery authorization alone does not grant device-management capability. Android/iOS enrollment, platform permissions, push-command authentication, fresh device attestation and anti-replay are separate requirements. Never claim arbitrary remote wipe/factory-reset prevention is universally supported.
6. Add organization creation/provisioning, seat-limit subscription synchronization, trusted invite acceptance, actor membership checks, admin MFA and audit logging. The v6 functions assume the principal has already been verified by the host application.
7. `checkEntitlement` is read-only. Every chargeable operation must lock the subscription row and perform quota check, mutation, audit and idempotency in one serializable transaction. Do not authorize based on the preflight response alone.
8. Stripe and mobile store/RevenueCat billing require independent verified provider integrations, refund/chargeback handling, authoritative state reconciliation and tenant mapping. Existing v2 provider adapter is a scaffold, not a live billing connection.
9. Add CSRF protection, throttling, least-privilege DB roles, encryption at rest, log redaction, audit retention, monitoring, backup restoration tests and security review.
10. Deploy only after isolated PostgreSQL concurrency, rollback, cross-tenant, stale-session, webhook replay, downgrade, and end-to-end device tests pass.

## Local validation
`npm install && npm run db:generate && npm run build && npm test`

**Do not run Prisma migrations on production until the host application's schema has been reconciled and the generated migration reviewed.**
