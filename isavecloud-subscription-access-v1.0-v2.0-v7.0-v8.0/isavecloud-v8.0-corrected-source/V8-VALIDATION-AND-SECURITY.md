# iSaveCloud v8.0 — corrected source and validation gates

This package is a **standalone integration scaffold**, not an integration into the real iSaveCloud application and **not production certified**.

## Changes from the earlier v8.0 package
- Reformat the six malformed inline Prisma blocks without changing fields, indexes, or defaults.
- Add an isolated React workspace manifest and TSX compiler settings.
- Retain the existing API, Stripe, mobile verifier interfaces, and test source.

## Commands (from the package root)
```bash
npm ci                 # if a lockfile is present; otherwise npm install
npx prisma validate    # requires DATABASE_URL, can be a placeholder PostgreSQL URL for schema-only validation
npx prisma generate
npx tsc --noEmit
npm test
npm audit --json
cd apps/web && npm install && npm run typecheck
```

## Blocking security work before any production release
1. Replace the placeholder session resolver with the existing backend's verified session/tenant identity, and enforce CSRF for cookie-authenticated state-changing requests.
2. Implement authoritative Stripe webhook reconciliation: verified signatures, event deduplication, trusted customer mapping, provider API fetch, and atomic tenant updates. Do not grant access directly from webhook payloads.
3. Implement real Apple App Store Server API and Google Play Developer API verifiers, plus signed server notifications and revocation handling; the current module accepts an injected verifier only.
4. Enforce device count, storage quota, and usage debit in the **same database transaction** as each corresponding business write, with concurrency tests on PostgreSQL.
5. Remove or disable legacy standalone `/consume` in production.
6. Run database migration tests only on an isolated disposable PostgreSQL instance; compare schema with the real backend before applying any migrations.
7. Fix dependency vulnerabilities after reviewing breaking changes. Never use `npm audit fix --force` without review.
8. Run authenticated end-to-end browser tests, tenant isolation tests, Stripe replay/reorder tests, and device-registration races.

## Release status
**NO-GO.** No live Stripe, mobile stores, production database, or real iSaveCloud backend was connected by this package.
