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
