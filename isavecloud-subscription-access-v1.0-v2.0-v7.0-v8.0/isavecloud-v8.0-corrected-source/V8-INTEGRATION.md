# iSaveCloud v7.1–v8.0 integration guide

## Status: NOT production certified
The actual iSaveCloud application repository, identity provider, billing credentials, store credentials, and PostgreSQL environment were not supplied. This is a **source integration kit**, not a deployment or proof of end-to-end certification. No live billing was performed.

## Additions
- v7.1: authenticated `/api/subscriptions/me`, `/entitlements`, `/checkout`, `/portal` router
- v7.2: Stripe Checkout and customer portal adapter; server-side customer mapping
- v7.3: verified Stripe raw-body webhook mount (event processing must use existing `reconcileBillingEvent` and a production Stripe retrieval adapter)
- v7.4: Apple/Google mobile verification port (must implement App Store Server API and Google Play Developer API with official credentials)
- v7.5: mobile transaction-to-tenant binding and replay protection
- v7.6: React/Tailwind subscription settings page
- v7.7: server session adapter with verified identity
- v7.8: entitlement read-only preflight (NOT authorization for a write)
- v7.9: schema addition for mobile bindings
- v8.0: unit boundary tests and release gates

## Mount into existing Express server
1. Supply `SessionResolver` that validates signature/issuer/audience, session revocation, expiration, tenant membership, and MFA requirements. `sessionMiddleware` is an adapter, not an identity provider.
2. Mount Stripe webhook BEFORE `express.json()`; use `verifiedStripeWebhook` and implement its `process` callback with deduplication, authoritative provider state retrieval and atomic reconciliation. Existing `src/billing.ts` has a reconciliation foundation; inspect it before use. Do not infer tenant from Stripe metadata alone.
3. Mount `subscriptionRouter({db,billing,authenticate:sessionMiddleware(resolve),identity:verifiedIdentity})` under `/api/subscriptions` AFTER `express.json()`.
4. For cookie-authenticated sessions, add CSRF protection and strict origin validation to POST routes. The included UI sends a CSRF header but the router does NOT validate it: integrate existing middleware.
5. Enforce HTTPS, CSP, request rate limits, secure cookie flags, and approved redirect hosts at your edge. Restrict Stripe success/cancel/return URLs to known HTTPS destinations.
6. Set up server-only `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, plan-to-price allowlist, and trusted billing customer mapping. Never expose secret keys in client builds.
7. Merge `prisma/v8-additions.prisma.txt` into existing Prisma schema; review SQL migration and backfill before applying.
8. Mobile verifier MUST call Apple's App Store Server API or Google Play Developer API; validate bundle/package, app account token, subscription group/product, environment, expiry, revocation, and notification signatures. This kit does NOT grant paid entitlements from client receipts. Configure store notifications and reconciliation worker.
9. Existing device/storage/recovery mutation endpoints must perform quota checks and mutations inside the SAME transaction. The old `/consume` endpoint is not a substitute and should be disabled or made internal-only. Review `src/access.ts` for caller-selected periods and subscription status handling before production use.
10. Preserve access to existing ownership evidence and safe recovery records on downgrades; never delete devices or backups automatically.

## Required release evidence (not performed)
- `npm ci`, `npx prisma validate`, `npm run build`, `npm test` with lockfile pinned
- Disposable PostgreSQL 16+ integration tests: serializable concurrency, duplicate/reordered webhooks, cross-tenant transaction reuse, quota races, deadlock retries
- Real Stripe test-mode checkout/portal and signed webhook delivery, Apple sandbox + Google Play license testing
- Browser E2E: account creation, role changes, upgrade, renewal, cancellation, grace, downgrade, expired, suspended, mobile/desktop sync
- Security: unauthorized access, CSRF, forged webhook, replay, SSRF/open redirect, tenant isolation, audit and secrets review
- Deployment: backups, migrations, rollback drill, monitoring/alerts, approval before production changes

## Critical caveats
- Existing baseline uses an isolated Express server and Prisma models. **Do not mount it blindly** if iSaveCloud uses another framework or table structure.
- Store verifier is an interface and must be implemented against provider APIs. Stripe webhook processing callback is intentionally not an implicit trust shortcut.
- UI is a reusable component, not a complete shadcn app or proof of design parity.
- No source code from the real iSaveCloud backend was accessible, so no actual integration or certification claim is made.
