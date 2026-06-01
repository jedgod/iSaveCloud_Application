# iSaveCloud Billing Page Pack

Full billing page for iSaveCloud with automatic regional/zonal pricing.

Includes:
- Next.js App Router billing page
- shadcn/ui pricing cards
- Express + PostgreSQL API
- IP/country based currency selection
- Billing plans, add-ons, invoices, and checkout session endpoint
- SQL migration for PostgreSQL

## Install web dependencies
```bash
cd apps/web
npx shadcn@latest add button card badge tabs switch separator select dialog table
npm install lucide-react
```

## Install API dependencies
```bash
cd apps/api
npm install express pg dotenv cors zod stripe
npm install -D @types/express @types/pg @types/cors
```

## Environment

### apps/web/.env.local
```env
NEXT_PUBLIC_API_URL=http://localhost:4000/api
```

### apps/api/.env
```env
PORT=4000
DATABASE_URL=postgresql://postgres:password@localhost:5432/isavecloud
STRIPE_SECRET_KEY=sk_test_replace_me
PUBLIC_WEB_URL=http://localhost:3000
```

## PostgreSQL
```bash
psql "$DATABASE_URL" -f migrations/20260530_billing.sql
```

## Run API
```bash
cd apps/api
npm run dev
```

## Route
```txt
GET  /api/billing/pricing
POST /api/billing/checkout
GET  /api/billing/account/:userId
GET  /api/billing/invoices/:userId
```
