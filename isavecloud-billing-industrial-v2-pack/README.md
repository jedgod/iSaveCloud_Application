# iSaveCloud Billing Industrial Pack

Production-oriented billing module matching the provided billing dashboard design.

Includes:

* Next.js App Router billing page
* shadcn/ui + Tailwind UI components
* Express API routes wired to an existing PostgreSQL pool
* PostgreSQL migration and seed-compatible catalog
* Geo/IP/locale region pricing detection
* RevenueCat adapter layer and webhook handler
* Billing history, downloadable packs, subscription selection, and checkout session endpoints

## Plan storage and pricing

|Plan|Storage|Monthly USD|
|-|-:|-:|
|Free|3 GB|$0|
|Basic|10 GB|$9.99|
|Pro|20 GB|$29.99|
|Enterprise|110 GB|$99.99|

## Expected env

### apps/api/.env

```env
PORT=4000
DATABASE\_URL=postgresql://postgres:password@localhost:5432/isavecloud
PUBLIC\_WEB\_URL=http://localhost:3800
REVENUECAT\_API\_KEY=rc\_secret\_xxx
REVENUECAT\_PROJECT\_ID=proj\_xxx
REVENUECAT\_WEBHOOK\_SECRET=change-me
STRIPE\_CHECKOUT\_FALLBACK\_URL=http://localhost:3800/billing
```

### apps/web/.env.local

```env
NEXT\_PUBLIC\_API\_URL=http://localhost:4000/api
```

## Install

```bash
cd apps/api
npm install express pg dotenv cors zod axios

cd ../web
npx shadcn@latest add button card badge dropdown-menu separator avatar
npm install lucide-react
```

## Database

```bash
psql "$DATABASE\_URL" -f migrations/20260531\_billing\_industrial\_v2.sql
```

## Wire API

In your existing Express server:

```ts
import { billingRouter } from './routes/billing.routes';
app.use('/api/billing', billingRouter);
```

The frontend page calls:

```txt
GET  /api/billing/context
POST /api/billing/checkout
GET  /api/billing/history
GET  /api/billing/packs/:packId/download
POST /api/billing/revenuecat/webhook
```

## Notes

* RevenueCat is implemented as an adapter so you can connect the live project keys later without changing the UI.
* If RevenueCat checkout is unavailable for web, the endpoint returns a safe fallback URL and logs the event.
* Region detection order: explicit query/header, Cloudflare/Vercel country headers, Accept-Language, IP fallback.

