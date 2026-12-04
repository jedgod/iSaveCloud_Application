# Release hardening status (branch `security/isavecloud-release-hardening`)

Base: `62fbb20` (pushed). Local only: not pushed, merged or deployed. Verdict: **NOT production-ready** (see "Open items").
Reference package reviewed: `isavecloud-release-hardening/` (illustrative files, mapped here to the real routes and services).

## What changed
| Area | Change | Evidence |
|---|---|---|
| API errors | `src/middleware/error-boundary.js`: request id, `notFound`, `errorBoundary`, and a 5xx sanitizer. Every 500/502/504 JSON body (about 150 handlers returned `error.message`) is replaced with a fixed message, stable `code` and `requestId`; the original is logged server-side only. 4xx client messages, 503 fixed-text messages and explicitly coded errors pass through. Thrown errors never reach the client. Response shape stays `{error: string, code, requestId}` so existing clients keep working | `test/release-hardening.test.js` (SQL, paths, connection strings, stack never appear; malformed and oversized bodies map to safe codes) |
| Login reconciliation | Removed the non-production branch that set a password for a row without one (first login owned the account) and the one that marked email verified. Plan reconciliation now runs only when the row has no plan information at all and fills only NULL columns (`COALESCE`); it cannot change an existing plan, subscription, limit, MFA setting or suspension (suspension is checked before it) and grants no paid entitlement | `advanced-auth`, `mfa`, `password-recovery`, `operations` suites |
| Risk step-up | A login whose risk decision is not an explicit ALLOW and that has no second factor is refused (403 `STEP_UP_UNAVAILABLE`, audited). It previously only wrote an audit event and signed the user in. `src/security/risk-step-up.js` added (deny on missing/unknown/failed risk or audit); it is **not yet wired** to specific routes, which keep their existing `sensitive-authorization` checks | `advanced-auth` test now requires 403, a documented code and no token fields; `release-hardening.test.js` (7 deny cases) |
| Uploads | Base64 upload routes (`registration-uploads`, `secure-files/upload`, `ocr/extract-id`) get their own parser ceiling `UPLOAD_JSON_BODY_BYTES` (default 21 MB, enough for the 15 MB file cap) with a Content-Length pre-check; other routes keep 10 MB. The 15 MB route cap was previously unreachable. Secure-file upload now derives the real decoded size (quota no longer trusts the client number) and the storage layer refuses more than `SECURE_FILE_MAX_BYTES` (15 MB). Reverse-proxy limits: `infrastructure/nginx/isavecloud-api.conf.example` | `release-hardening.test.js`, `secure-file-storage.test.js` |
| Health | `/health/live` (no dependencies) and `/health/ready` (database with a 2 s timeout plus an optional dependency hook, `ready`/`not_ready` only). `/health` unchanged | `release-hardening.test.js` (DB failure, hang, dependency failure; no details leaked) |
| Expo web auth | `tokenVault.ts`: on web the session lives in memory only and any old `localStorage` entry is purged; native keeps the OS secure store. Consequence: a web page reload requires signing in again. The HttpOnly-cookie session flow (backend sets the refresh cookie, same-origin proxy, CSRF/Origin checks) is **not built**; the Next.js web app already uses that pattern, Expo web does not | typecheck only; no browser test |
| Root Jest | Root `react-native` 0.86.3 and `@react-native/babel-preset` 0.86.3 added as devDependencies (same version as the mobile workspace); lockfile updated | root Jest: 2 suites, 9 tests passed |
| Next.js 16 | Removed a no-op `webpack` hook that Next 16 rejects with Turbopack; production build and production-server smoke test pass | build exit 0 (compile 7.9 min); `next start`: `/login` 200, security headers present, foreign-Origin login POST refused (403) |
| Mobile typecheck | `paths` entry so the root-hoisted `expo-notifications` resolves the `expo` types (the committed lockfile already hoists it that way) | mobile typecheck exit 0 |
| CI | `.github/workflows/release-gates.yml`: API suites on disposable PostgreSQL, root Jest, session/CSRF node tests, web+mobile+contracts typecheck, `web:build`, production smoke, `npm audit --omit=dev --audit-level=high` | not executed on GitHub yet |

## Test results (this machine, Windows, existing `node_modules` after `npm install`; not a clean `npm ci`)
- API, scratch-database config, full suite before the final fixes: 16 suites, 288 tests, 286 passed, 2 failed. Both failures were caused by this change (an intentional 503 message was being sanitized; the risk test encoded the old fail-open behavior). After the fixes the three affected suites (`advanced-auth`, `password-recovery`, `release-hardening`) pass: 43/43. The full suite was not re-run end to end after the fixes.
- Root Jest 9/9; web typecheck, mobile typecheck pass; `node --test` session/CSRF 9/9; Next 16 build passes.
- `npm audit --omit=dev`: 9 moderate, **1 high** (`js-yaml` <=3.15.1), 0 critical. The high one is reachable only through `@istanbuljs/load-nyc-config` (Jest coverage tooling) and `@expo/xcpretty` (iOS build output formatting): build/test tooling, not the API or web runtime. Not fixed here; the CI audit gate will fail on it until it is updated or explicitly excepted.

## Open items (unchanged or not done)
- Clean `npm ci` reproducibility of this lockfile and the GitHub Actions run of the new workflow.
- Redis certification, capacity and RTO/RPO, production fingerprint and drift report, independent review (see the v8.3 release evidence).
- Expo web HttpOnly-cookie session flow; browser XSS/CSRF/cookie-attribute tests.
- Wiring `risk-step-up.js` to individual protected routes; upload tests for multipart, chunked, aborted transfer and partial-file cleanup (the JSON upload path has size-boundary tests only at unit level).
- Health readiness does not yet check the shared rate limiter or migrations.
- Account-reconciliation tests for suspended/deleted accounts with concurrent logins were not written.
- `.env.example` at the repository root currently holds what look like real RevenueCat keys (a working-tree edit, intentionally not committed): remove them and rotate the keys.


# Phase H2 (security closure), first increment
Local only; `a51281d` (Phase H1) was pushed to `origin/security/isavecloud-release-hardening` on request. Nothing from H2 is pushed.

| Item | Change | Evidence |
|---|---|---|
| RevenueCat credentials | Real-looking RevenueCat secret/webhook keys had been typed into the tracked root `.env.example`. They were never committed or pushed (history searched). The values were moved to the git-ignored `apps/api/.env.revenuecat.local` and the example restored to placeholders. `scripts/check-no-secrets.cjs` (values never printed) now fails on RevenueCat secret keys, private-key blocks, AWS key ids, long hex secrets, and non-placeholder values in `*.example` files; it runs in CI. **The keys were exposed in a working-tree file shown in an editor and this session; rotate them in RevenueCat.** | scanner clean over all tracked active files; unit test 3/3 |
| Route-level step-up | `requireAuth` + `requireRecentAuthentication` added to: backup restore and delete; device wipe, secure-freeze, remove, delete-permanently, delete; secure-file delete and share; share-link create and extend; ownership-document delete. Share revoke deliberately stays open (it only reduces exposure). `requireRecentAuthentication` was already fail-closed (no session 401, stale 403, DB error forwarded to the error boundary) | `test/route-step-up.test.js` introspects the real routers (12 routes) and tests the guard: 18/18 |
| Web client for step-up | `apps/web/components/StepUpGate.tsx` (mounted in the root layout): on `403 STEP_UP_REQUIRED` from `/api/*` it asks for the password, calls `/api/auth/reauthenticate`, retries once. Password is held in component state only. Without it, web users would have been blocked from destructive actions five minutes after sign-in. Mobile already had `useStepUp` | web typecheck passes; **no browser test yet** |
| Share-code entropy | Share codes 40 to 128 bits, generated passcodes 24 to about 59 bits (`src/lib/share-credentials.js`, used by both routes and the TS service). No public redeem route exists in this API, so attempt throttling is not applicable yet and must be added with that route | `test/share-credentials.test.js` |

Complete API regression after these changes (scratch databases, existing `node_modules`): 19 suites, 312 tests: 311 passed, 1 failed on the first run. The failure was an over-broad assertion in the new share test (it matched an unrelated request-id generator); after narrowing it, the share, step-up and scanner suites pass 24/24. The whole suite was not re-run after that one-line test fix.

## Still open in H2
MFA downgrade and push-MFA findings; secure-files MIME/audit/quota follow-ups; backups legal-hold delete; police-report attestations; wiring `risk-step-up.js` where the existing checks do not cover a route; multipart and aborted-upload tests; browser tests for the step-up prompt, CSRF and cookies; clean `npm ci` run; GitHub Actions run; Expo web cookie session flow.
