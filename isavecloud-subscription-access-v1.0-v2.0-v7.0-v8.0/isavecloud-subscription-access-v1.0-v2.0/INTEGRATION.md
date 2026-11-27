# iSaveCloud v1.6–v2.0 integration contract

## Status
Implementation package, **not connected to the actual iSaveCloud repository**. No real PostgreSQL, Stripe, mobile, or browser end-to-end tests have been run. Existing v1.0–v1.5 code is retained, including its unsafe demonstration `/consume` route: **remove or disable that route before deployment**.

## Integration steps
1. Compare the Prisma schema with the live database; merge models rather than replacing the existing schema. Review and generate a migration in an isolated database; deploy only after backup/rollback review.
2. Mount `stripeWebhookRouter(adapter, STRIPE_WEBHOOK_SECRET)` **before** `express.json()` and **outside** the session middleware. Implement `adapter.retrieveSubscription` using the server-side Stripe API, mapping trusted price IDs to approved plans. Do not accept a plan from webhook metadata or the client.
3. Create `BillingAccount` only after a verified checkout/session or authenticated billing account linking flow. Never accept a tenant ID from Stripe metadata without validating it against your internal checkout record.
4. Provision a Subscription row when the authenticated tenant is created. Use the existing verified session and membership service to supply `Principal`; never accept browser-supplied tenant or role headers.
5. Call `registerDevice()` inside the real authenticated device registration route after device ownership/pairing proof. Fingerprint must be a server-derived, tenant-scoped cryptographic hash, not a client-provided raw device identifier. Approval/pairing and fingerprint binding are **not included** in this package.
6. Define explicit policy for grace periods, canceled-at-period-end, chargebacks, and provider outage. This implementation fails closed for all non-active states; it does not itself schedule renewals or cancel Stripe subscriptions. Stripe is the source of truth and events trigger reconciliation.
7. On downgrade, preserve existing device and recovery records; block new registrations when over limit. Add an owner-facing remediation flow. Never delete protected evidence automatically.
8. Set production secrets via a secret manager; TLS, CSRF protection for cookie sessions, rate limits, MFA, least-privilege DB roles, alerts, and audit retention remain deployment responsibilities.

## Test commands
`npm ci` (or `npm install` if no lockfile), `npx prisma generate`, `npm test`, `npm run build`.

## Required certification (not supplied)
Real PostgreSQL concurrent registration and rollback tests; webhook duplicate/reordered event tests; tenant-isolation tests; real Stripe test-mode renewal/cancel/refund/chargeback flows; device ownership tests; end-to-end desktop/mobile auth tests; failure injection, observability, and migration rollback.

## Architecture caveats
- Webhook reconciliation requires a trusted server-side provider adapter; it is deliberately not configured with any API key or assumed Stripe account.
- Billing state changes require reliable retries and a dead-letter queue for persistent failures; returning HTTP 503 requests Stripe retries, but is not sufficient by itself for operational assurance.
- `authorize()` from v1.5 still consumes quota separately from domain writes. Refactor protected backup/recovery operations into one database transaction before production.
- Quotas in `src/policy.ts` are illustrative and must be product-approved.
