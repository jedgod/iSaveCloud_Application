# iSaveCloud Subscription Access Control v1.0–v1.5

**Integration scaffold, not a certified production deployment.** It must be wired into the actual iSaveCloud identity/session and billing systems before release. Example quotas are placeholders requiring product approval.

## Milestones
- v1.0: typed plans, features and entitlements (`src/policy.ts`)
- v1.1: tenant-scoped subscription and audit models (`prisma/schema.prisma`)
- v1.2: server-side authenticated access endpoints (`src/server.ts`)
- v1.3: serialized quota enforcement and transactional audit (`src/access.ts`)
- v1.4: fail-closed unknown/inactive subscriptions and request validation
- v1.5: policy tests, deployment contract, security release checklist

## Setup
1. `npm install` and `npm run db:generate`.
2. Set DATABASE_URL securely; create PostgreSQL schema with `npx prisma migrate dev --name subscription_access` in development, review SQL, then `npm run db:migrate` in deployment.
3. Integrate `setSessionVerifier()` with the EXISTING server-side authenticated session lookup; it deliberately rejects all requests until configured.
4. Embed `authorize()` INSIDE each protected business operation, not only a separate consume endpoint. Ensure the business write and quota debit share one transaction, and add a stable idempotency key for retries.
5. Run `npm test` and integration tests against real PostgreSQL.

## Security gates before production
- Replace example limits with approved product catalog and immutable price/feature versions.
- Add verified Stripe/RevenueCat webhooks: raw-body signature verification, replay protection, event-id deduplication, out-of-order handling, tenant mapping from trusted billing records; never accept client-declared plans.
- Build a server-only billing transition service with strict role checks, account suspension, cancellation/grace/renewal policies, refunds and chargeback handling.
- Use authenticated sessions, CSRF protection for cookie sessions, origin validation, rate limiting, MFA for billing administrators, and secure secret storage.
- Move quota consumption and the protected domain mutation into ONE database transaction; the included HTTP consume endpoint alone is not sufficient for chargeable operations.
- Define quota periods server-side (UTC or billing-cycle), never trust a client-supplied period; reconcile storage byte usage against actual stored objects.
- Add idempotency on every quota-consuming operation and test concurrency, rollbacks, retry storms, multi-tenant isolation and database failures.
- Restrict API binding behind a trusted reverse proxy; enforce TLS, monitoring, structured redacted audit logging, retention, and backups.
- Enforce subscription on every relevant API, worker and download path; UI hiding alone is not authorization.

**Do not expose the `/consume` endpoint as an authoritative standalone quota charge in production.** It is included for integration testing and demonstration only.


## v1.6–v2.0 extension
See [INTEGRATION.md](INTEGRATION.md) for security boundaries and deployment steps. New modules: `src/billing.ts`, `src/webhooks.ts`, `src/device-registration.ts`, `src/lifecycle.ts`; additive Prisma models and `tests/v2-security.test.ts`.
