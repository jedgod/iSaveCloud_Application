# iSaveCloud Global User Map API

Standalone PostgreSQL API and integration adapter for the Admin Center Global User Map. The current workspace did not contain the iSaveCloud application repository, so this pack provides the backend, schema, client API, geographic drill-through contracts, and integration instructions. The client helpers are designed to be imported into the existing Admin UI; they are not a claim that absent application pages have already been modified.

## Included

- PostgreSQL schema for country-level user geography and related page summaries.
- Admin API for map summary, country/region aggregates, registration trends, support coverage, and derived recommendations.
- Aggregated geography endpoints for Users & Teams, Security Center, Storage & Plans, Billing, Support Tickets, and Audit Logs.
- Shared filters and navigation helpers so the same country/region/date scope follows a user from Mapping into a related Admin page and back.
- OIDC/JWKS JWT validation for admin read routes and a separate shared-secret-protected account sync endpoint.
- Tests for filter validation, SQL parameterization, and cross-page drill-down links.

## Run locally

1. Copy `.env.example` to `.env` and set the local database password to match `docker-compose.yml`.
2. Start PostgreSQL with `docker compose up -d db`.
3. Apply the schema: `psql "$DATABASE_URL" -f db/001_global_user_map.sql`.
4. Set OIDC values to a test identity provider that issues RS256 JWTs with `role: admin` (or `super_admin`), `admin:read`, and `admin:geo:read` in the `permissions` array.
5. Install and run: `npm install`, `npm test`, `npm start`.
6. Check `GET /healthz` for database readiness.

The compose database password is for local development only. Use a managed PostgreSQL service, TLS, managed secrets, and an ingress rate limit in deployment.

## API

All Admin endpoints require `Authorization: Bearer <OIDC access token>` and the permissions above. Responses contain aggregate values only; no endpoint in this pack returns a user's email, phone number, address, coordinates, or raw user ID.

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/admin/global-user-map` | Dashboard payload: summary, regions, countries, trends, insights, and support coverage |
| `GET /api/v1/admin/global-user-map/summary` | User count, countries reached, registrations in period, verified rate |
| `GET /api/v1/admin/global-user-map/regions` | Aggregated values for map regions |
| `GET /api/v1/admin/global-user-map/countries` | Country counts, share, new registrations, verification rate |
| `GET /api/v1/admin/global-user-map/trends` | Registration time series; `granularity=day|week|month` |
| `GET /api/v1/admin/global-user-map/insights` | Rule-based growth, MFA, and coverage recommendations |
| `GET /api/v1/admin/global-user-map/support-coverage` | Region-level support staffing coverage |
| `GET /api/v1/admin/users/geo-summary` | User status and plan aggregates for Users & Teams |
| `GET /api/v1/admin/devices/geo-summary` | Active, trusted, and untrusted device/session aggregates |
| `GET /api/v1/admin/security/geo-summary` | MFA and security event aggregates for Security Center |
| `GET /api/v1/admin/storage/geo-summary` | Latest storage usage aggregates for Storage & Plans |
| `GET /api/v1/admin/files/geo-summary` | Sharing scope and scan-state aggregates for Files & Sharing |
| `GET /api/v1/admin/billing/geo-summary` | Active MRR and subscription aggregates for Billing |
| `GET /api/v1/admin/support/geo-summary` | Case status and priority aggregates for Support Tickets |
| `GET /api/v1/admin/audit/geo-summary` | Audit action/result aggregates |
| `GET /api/v1/admin/integrations/health` | Integration state and webhook delivery health |
| `GET /api/v1/admin/system/status` | System service health |

Common query parameters: `countryCode=GH`, `regionCode=WEST_AFRICA`, `accountStatus=active`, `planCode=pro`, `from=2026-10-01`, `to=2026-10-22`, `metric=users|newRegistrations|verified|plans`.

## Account registration and profile updates

After an account is created or its verified country/status/plan/MFA values change, call `syncUserGeo` from the existing trusted server-side event handler in `src/registrationSync.js`. The event must supply a verified ISO country code/name and a region code from the application's canonical geography registry. Do not derive or store precise location for this map. For account deletion, call `removeUserGeo`; the API marks the index row as deleted so historical aggregates can follow the application's retention rules.

The internal sync endpoints are:

- `PUT /internal/v1/admin-map/users/:userId`
- `DELETE /internal/v1/admin-map/users/:userId`

They require `X-Internal-Geo-Sync-Secret`; keep this endpoint private to the application network and rotate the secret through the deployment secret manager.

## Wire the Admin UI pages

Import `globalUserMapApi`, `loadPageGeoSummary`, `buildGeoDrilldown`, and `buildMapHref` from `src/adminClient.js`.

1. On Mapping load, call `globalUserMapApi.dashboard(filters, { token, signal })`.
2. On a map region/country click, set `regionCode` or `countryCode` in the shared filter state.
3. Use `buildGeoDrilldown("users" | "devices" | "security" | "storage" | "files" | "billing" | "support" | "audit", filters)` for the page link. The corresponding page should call `loadPageGeoSummary(pageKey, filters, { token })` and retain the filter chips.
4. Add a “View on Map” action to those pages using `buildMapHref(filters)` so the map opens with the same geography and date range.
5. Clear geography filters with an explicit “Clear map scope” action; do not silently discard the selected country when navigating.

Integrations and System Settings are available through their own global health endpoints; they do not receive a country filter because their data is organization-wide.

## Schema adapter notes

This pack creates a normalized `admin_user_geo` index. Existing application tables are not assumed. Populate it from the trusted registration/profile event adapter, and populate `admin_security_events`, `admin_storage_snapshots`, `admin_billing_snapshots`, `admin_support_cases`, `admin_audit_events`, `admin_integrations`, `admin_webhook_events`, `admin_system_health`, and `admin_region_support_coverage` from the corresponding live services. Verify each field mapping against the actual iSaveCloud schema before deployment. The local schema is additive and avoids changing application-owned user tables.

## Security and operations

- JWT signatures and claims are verified against configured OIDC JWKS, issuer, audience, and RS256.
- Admin endpoints require both `admin:read` and `admin:geo:read` permissions.
- All user-provided SQL values are parameterized; query identifiers are fixed in source.
- The map stores country and region only; it intentionally omits exact coordinates and direct identifiers from read responses.
- The internal sync credential belongs only in server-side secrets and should never be exposed to a browser.
- Put the API behind TLS, network restrictions for internal sync, an ingress rate limiter, monitoring, and database backups.
- Enforce the application's data retention/deletion policy on the index and event/snapshot tables.

The SQL uses parameterized query support from node-postgres, and the OIDC middleware uses `jose` JWT verification with issuer and audience checks.
