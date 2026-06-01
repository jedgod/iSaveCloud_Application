# iSave Cloud Enterprise Starter Pack

A comprehensive monorepo scaffold for **iSave Cloud**: a secure device identity vault, theft recovery assistant, evidence timeline, encrypted vault/cloud storage foundation, and admin operations platform.

## Included

- NestJS API server
- PostgreSQL database with Prisma schema
- Docker Compose for PostgreSQL, Redis, and pgAdmin
- Next.js user portal with shadcn-style components
- Next.js admin dashboard with shadcn-style components
- Shared packages for validation, types, UI, and security utilities
- Seed script with demo user/admin/device/case
- Secure reveal session module for sensitive identifiers
- Theft mode, recovery report, location log, device, vault, cloud file, notification, subscription, audit modules
- Mobile Expo React Native folder structure
- Docs and runbook

## Local setup

```bash
cp .env.example .env
cd infrastructure/docker && docker compose up -d && cd ../..
pnpm install
pnpm db:generate
pnpm db:push
pnpm db:seed
pnpm dev:api
pnpm dev:web
pnpm dev:admin
```

## Main URLs

- API: http://localhost:4000
- API health: http://localhost:4000/health
- User portal: http://localhost:3000
- Admin portal: http://localhost:3001
- pgAdmin: http://localhost:5050

## Demo credentials

- User: `user@isavecloud.test` / `Password123!`
- Admin: `admin@isavecloud.test` / `Password123!`

## Production note

This app should not claim guaranteed third-party remote lock, factory-reset prevention, or always-on real-time tracking on consumer iOS/Android. The correct product positioning is: **secure device identity storage, theft recovery guidance, last-known location, evidence export, carrier blacklist support, native protection setup guidance, and encrypted vault/cloud backup.**


## Gap Identified Pack
See `GAP_ANALYSIS.md`, `docs/PRODUCTION_CHECKLIST.md`, and `docs/GAP_TO_CODE_MAP.md` for the remaining work and the files added to close those gaps.
