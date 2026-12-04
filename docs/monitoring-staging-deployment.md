# Monitoring, staging and deployment pipeline (prepared, nothing activated)

Everything here is configuration or code that is inert until you adopt it. No production change, deployment or restart was made.

## Monitoring (your decision: central structured logs, health checks, error alerts, security-event monitoring)
- **Structured logs: implemented.** `apps/api/src/middleware/structured-log.js` writes one JSON line per finished request to stdout (`LOG_FORMAT=json`, on by default when `NODE_ENV=production`, `LOG_FORMAT=off` to disable). Fields: `ts, level, event, requestId, method, route (template), status, durationMs, userId, ip`, plus `securityEvent` for 401/403/429. It never logs query strings, headers, cookies or bodies; unmatched URLs are collapsed to `(unmatched)`. Tested (5 tests). Ship stdout with your platform agent (Loki/Datadog/CloudWatch). Server errors already carry the same `requestId` the client sees.
- **Health checks:** `/health/live` (process), `/health/ready` (database, 2 s timeout). Probe `ready` externally and page after 2 minutes. Readiness does not yet check the rate limiter store or migrations.
- **Alerts:** `infrastructure/monitoring/alert-rules.example.yml` (API availability, 5xx rate, latency, sign-in saturation, auth-failure and rate-limit spikes, step-up lockouts, malware blocked, scanner unavailable, audit tamper attempts). Metric names are placeholders: log-derived metrics must be defined in your log platform.
- **Security events already written to the audit table:** `UPLOAD_BLOCKED_MALWARE`, `UPLOAD_REFUSED_SCAN_UNAVAILABLE`, `SENSITIVE_ACTION_AUTHORIZED`, `MFA_VERIFICATION_FAILED`, `MFA_RECOVERY_CODE_USED`, `MFA_CHALLENGE_CREATED`, `RISK_STEP_UP_UNAVAILABLE`. Feed them to the same alerting.
- **Still missing:** an error tracker (stack traces grouped by request id), uptime probes from outside, dashboards, on-call rota, log retention policy (counsel input needed).

## Staging (your decision: isolated, separate PostgreSQL, Redis, credentials and test billing)
`infrastructure/staging/docker-compose.staging.example.yml`: own PostgreSQL, Redis and ClamAV on a private network, `NODE_ENV=production` so staging behaves like production (secure cookies, malware scanning on, sanitized errors), unique secrets that must come from a secret store (the compose file refuses to start without them), RevenueCat **sandbox** key and a separate webhook secret, OCR external off, super-admin gate on. Notes:
- This branch's API does not use Redis yet (in-memory rate limiter). `REDIS_URL` is provided for the v8.3 Redis limiter; remove it until that code is ported.
- Staging data must be synthetic or masked; never a production restore without masking.
- Run the browser e2e (`scripts/e2e/step-up-browser.e2e.cjs`, which includes MFA sign-in) and the load harness against staging, not production.

## Deployment pipeline (your decision: build, security checks, staging, approval, production, rollback gates)
`infrastructure/ci/deploy-pipeline.example.yml` (kept outside `.github/workflows` so it does not run): manual dispatch of an exact commit or tag, image build, secret scan, `npm audit --omit=dev --audit-level=high` (now passes), a placeholder for container image scanning, deploy to the `staging` environment with migrations and smoke tests, then the `production` environment which requires reviewer approval, a verified backup, additive migrations, health check and an automatic rollback gate on error rate or latency. Before adopting: registry login and push, image scan, the real deploy commands, the Environments and their secrets, and a rehearsal of the rollback gate in staging.

## What still needs a human
Choose the log platform and alerting vendor; create the environments and secrets; the production fingerprint; approval of every production-affecting step.
