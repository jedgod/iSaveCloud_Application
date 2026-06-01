# Implementation checklist

1. Copy `apps/web/app/billing/page.tsx`, `apps/web/components/billing/BillingPageClient.tsx`, and `apps/web/lib/billing-api.ts` into your web app.
2. Copy `apps/api/src/routes/billing.routes.ts`, `services/*`, and `db/pool.ts` into your Express API.
3. Register route: `app.use('/api/billing', billingRouter)`.
4. Run migration: `psql "$DATABASE_URL" -f migrations/20260531_billing_industrial_v2.sql`.
5. Add env values for `NEXT_PUBLIC_API_URL`, `DATABASE_URL`, and RevenueCat keys.
6. Install shadcn components: `button card badge dropdown-menu separator avatar`.

## RevenueCat flow

- UI calls `POST /api/billing/checkout`.
- API resolves plan's RevenueCat product id.
- Adapter returns checkout URL or fallback if RevenueCat web checkout is not configured.
- RevenueCat webhooks are stored in `revenuecat_webhook_events` and mirrored into `billing_events`.

## Region pricing flow

- API detects country from query, Cloudflare/Vercel headers, or locale.
- Prices are converted by `pricing_regions.fx_rate_to_usd`.
- UI shows plan pricing and storage values returned by API.
