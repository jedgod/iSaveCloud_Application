# Admin geographic filtering

The map's countryCode or regionCode links scope Users, Support, Security,
Devices & Sessions, Storage & Plans, Files & Sharing, Billing and Audit Logs.
Geography means the country supplied at account registration; device locations,
billing addresses and IP geolocation do not determine membership.

The six additional operational dashboards use request-local SQL read views.
Owner membership is applied before aggregation, ordering, limits and pagination,
so charts, tables, KPIs and their CSV exports use the same scope. Accounts without
a recognized registration country are excluded from a specific country/region.
Audit events are scoped by account actor or account target. Global settings,
policy approvals and plan definitions remain global, as the scope banner states.
Filtering is a view feature; existing server authorization and mutation confirmations
remain required.

Authenticated administrator endpoints, under the existing `/api` and `/api/v1`
mounts:

- `/global-user-map/countries`: countries, summary and filter metadata
- `/global-user-map/regions`: regional aggregates
- `/global-user-map/trends`: registration time series
- `/global-user-map/insights`: recommendations
- `/global-user-map/support-coverage`: recorded regional coverage

The operations-prefixed aliases serve the same resources through the web proxy.
All five accept the same date, metric, status, plan, granularity and geographic
parameters. A bounded five-second aggregate cache shares work across the five
requests; administrator authorization runs on every request. Coverage changes
invalidate this cache. The combined `/operations/geo-map` remains compatible.

The world layer retains all countries for navigation. Summary, trends, insights,
top countries and regional report panels follow the selected scope. Shading uses
the selected metric relative to the largest country value; neutral polygons have
zero/no recorded metric value. Boundary attribution is in `public/maps/README.md`.
