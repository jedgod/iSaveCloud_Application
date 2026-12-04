# iSaveCloud Release Hardening — integration reference

**Status:** Implementation reference, NOT a production-ready drop-in patch. No repository was supplied for exact imports, routes, database columns, dependencies or CI commands. No production database accessed. No tests run against the real iSaveCloud repo.

## Files
- `apps/api/src/middleware/error-boundary.js`: safe error serialization with request IDs and fixed public messages. Place AFTER routes and a 404 handler; replace any existing `res.status(500).json({error:err.message})` paths. Review logger redaction.
- `apps/api/src/security/risk-step-up.js`: fail-closed risk and step-up middleware. Inject existing authenticated session, risk service, step-up verifier and audit sink. Deny on unavailable risk service.
- `apps/api/src/security/upload-limits.js`: size policy and stream byte limit. Align with reverse proxy, multipart parser, cloud storage and plan quotas. Remove partial uploads on failure.
- `apps/api/src/services/account-reconciliation.js`: safe login-time account inspection; no silent mutation. Adjust SQL to real users table and statuses. Invoke AFTER primary authentication inside existing transaction.
- `apps/api/src/routes/health.js`: liveness/readiness routes; use existing pool and dependency checks; keep responses non-sensitive.
- `apps/mobile/src/auth/web-token-policy.ts`: same-origin cookie session transport; requires backend HttpOnly cookie, CSRF and Origin protections. Mobile native should use platform secure storage and distinct transport.
- `.github/workflows/release-gates.yml`: illustrative API/web CI. Must align package lock locations, test scripts, integration DB, secrets, and Next.js build env.
- `scripts/diagnose-root-jest.ps1`: diagnosis; do not install unpinned React Native without Expo compatibility check.
- `apps/api/test/security-hardening.test.js`: Jest example regression tests.

## Wiring example (Express)
```js
const { createHealthRouter } = require('./src/routes/health');
const { notFound, errorBoundary } = require('./src/middleware/error-boundary');
app.use(createHealthRouter({pool, checkDependencies: async () => {/* check schema/migrations and critical dependencies */}}));
// existing authenticated routes and upload routes here
app.use(notFound);
app.use(errorBoundary(redactedLogger));
```

## Root Jest closure
1. Run `scripts/diagnose-root-jest.ps1` and inspect `package.json`, `jest.config.*`, Expo SDK and lockfile.
2. Prefer testing React Native from the mobile workspace (`npm --workspace apps/mobile test`) with its own preset and dependencies.
3. If root Jest must run the React Native preset, add an Expo-compatible React Native devDependency at the correct workspace scope; update and commit the lockfile; use `npm ci` in a fresh clone to prove reproducibility. Never guess the React Native version.

## Mandatory release evidence
- Full root/mobile/API/web tests in a single clean-install run; repeat legacy flaky suites under controlled load.
- Next.js 16 `npm run build` and actual production server smoke test (not only typecheck).
- DB integration and auth tests with disposable PostgreSQL, no production access.
- Upload boundary tests (exact max, max+1, missing/fake Content-Length, multipart, chunked, aborted transfer, partial cleanup).
- Account self-healing tests (suspended, deleted, expired, MFA, paid entitlements, concurrent logins).
- Risk engine timeout and missing-decision tests; step-up proof bound to session, action and freshness.
- Health readiness transitions for DB outage, schema drift and dependency outage; no sensitive details.
- Browser token theft/XSS and CSRF checks; verify HttpOnly, Secure, SameSite cookie attributes.
- CI full install/build/test; lockfile integrity, audit, dependency scan, rollback rehearsal and load tests.
- Read-only reviewed production fingerprint and drift report; separate approval for migration.

## Safety gates
NO-GO until release evidence exists. No push, merge, migration, production restart or deployment authorized by this package.
