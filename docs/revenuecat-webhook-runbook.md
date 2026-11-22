# RevenueCat webhook: configuration, rotation and verification

Applies to branch `security/isavecloud-release-hardening` (local, unpushed). Nothing here was applied to RevenueCat or production.

## What the server really does (from the code)
- Live receiver: `apps/api/src/routes/revenuecat-webhook.js`. Registered paths (it is mounted at both `/api` and `/api/v1`):
  `POST /api/billing/revenuecat/webhook`, `POST /api/webhooks/revenuecat`, and the same two under `/api/v1`.
  The path in RevenueCat must be one of these, on the host that actually serves the API.
- Before this change it verified **only** the `Authorization` header. **Turning on HMAC signing in the RevenueCat dashboard did not make the backend check the signature**; the header was ignored. It is now verified (below).
- `src/routes/billing.routes.ts` also contains a webhook handler that compares `REVENUECAT_WEBHOOK_SECRET` directly. It is TypeScript, not mounted by the Express app, and was left alone; do not point RevenueCat at it.

## What the screenshot shows, and what to change
| Setting | Now | Do this |
|---|---|---|
| Webhook URL | `https://www.isavecloud.com` | Replace with the real receiver URL: `https://<host that serves the API>/api/billing/revenuecat/webhook`. The site root is not a receiver. Confirm the host and the `/api` mapping in your reverse proxy first; do not assume `www` serves the API |
| Authorization header value | masked | Rotate, then store the new value as `REVENUECAT_WEBHOOK_AUTH_TOKEN` (the server compares `Bearer <value>`; RevenueCat must send exactly that string) |
| HMAC signing | enabled | Keep. Rotate the secret; RevenueCat shows it **once**; store it as `REVENUECAT_WEBHOOK_HMAC_SECRET` |
| Environment | both | Prefer **Production only** for the production URL and a separate integration (sandbox only) for staging. If you keep "both", the server still ignores the wrong environment (see below) |

**Do not send this webhook through the Next.js web app.** `apps/web/app/api/[...path]/route.ts` would receive a request on `www` and forward only a few headers (`content-type`, `authorization`, `idempotency-key`), so the signature header would be dropped and every delivery would fail verification (and be retried). Point RevenueCat at the API host directly.

## Server behavior now
1. `Authorization` must match `REVENUECAT_WEBHOOK_AUTH_TOKEN` (constant time). Not configured gives 503.
2. HMAC: header `X-RevenueCat-Webhook-Signature: t=<timestamp>,v1=<hex>`; the digest is HMAC-SHA256 of `<t>.<raw body>` keyed with the signing secret ([RevenueCat docs](https://www.revenuecat.com/docs/integrations/webhooks)). Computed over the exact raw bytes (the route reads its own raw body, mounted before the JSON parser), constant-time compare, 5 minute window, several `v1` values accepted so a rotation can overlap.
   - Required in production (`REVENUECAT_WEBHOOK_REQUIRE_HMAC` defaults to true when `NODE_ENV=production`). If required and `REVENUECAT_WEBHOOK_HMAC_SECRET` is missing the endpoint answers 503 and changes nothing. If a signing secret is configured it is always enforced.
3. Environment isolation: events whose `environment` differs from `REVENUECAT_EXPECTED_ENVIRONMENT` (default `PRODUCTION` in production, `SANDBOX` otherwise) are acknowledged with `ignored_environment` and change nothing.
4. The event is only a trigger: entitlements come from RevenueCat's subscriber API, and event ids are processed once (duplicates change nothing). A replayed signed delivery older than 5 minutes is refused.
5. Raw error text is never returned and provider/database details are not logged.

## Rotation procedure (owner actions, in this order)
1. In RevenueCat: rotate the **API secret key** (the old `sk_...` was exposed in a working-tree file), the **Authorization header value** and the **HMAC signing secret**. Copy the new signing secret immediately; it is shown only once.
2. Put the new values in the server's secret store (not in any tracked file): `REVENUECAT_SECRET_KEY`, `REVENUECAT_WEBHOOK_AUTH_TOKEN`, `REVENUECAT_WEBHOOK_HMAC_SECRET`. Restarting a production service needs your separate approval.
3. Set the Webhook URL to the real receiver (above) and the environment filter.
4. Verify from outside with the self-test (only harmless `TEST` events are sent; secrets are read from the environment and never printed):
   ```
   REVENUECAT_WEBHOOK_AUTH_TOKEN=... REVENUECAT_WEBHOOK_HMAC_SECRET=... \
     node scripts/revenuecat-webhook-selftest.cjs --url https://<api host>/api/billing/revenuecat/webhook --environment PRODUCTION
   ```
   Expect: valid request accepted; missing Authorization, missing signature, wrong-secret signature, stale timestamp and altered body all 401; the other environment acknowledged and ignored.
5. Use RevenueCat's own "send test event" for the sandbox integration and confirm it is accepted only by the staging deployment.
6. Check application logs and CI/test output for the old and new values (`node scripts/check-no-secrets.cjs` covers tracked files only).
7. Revoke the old credentials in RevenueCat and delete `apps/api/.env.revenuecat.local` (it holds the exposed values).

## What is verified here and what is not
- Verified locally by tests: valid signature accepted; missing, wrong-secret, malformed, stale, future-dated and tampered signatures refused; re-serialized JSON refused; Authorization still required; fail-closed when HMAC is required but unconfigured; rotation overlap; sandbox/production isolation; nothing touches the database or provider on any refusal. Duplicate event handling is covered by the existing billing tests.
- **Not verified:** the real RevenueCat signature on a real delivery (the format follows RevenueCat's documentation; confirm with step 4/5), the production URL/proxy mapping, whether the old exposed credentials are revoked, and the RevenueCat-side retry behavior.
