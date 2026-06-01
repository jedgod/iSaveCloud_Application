# iSaveCloud Enterprise Pack

Production-style monorepo for a Google Drive + Dropbox + iCloud + Secure Vault platform.

## Apps

- `apps/api`: NestJS API with auth, files, vault, sharing, devices, billing, backup, audit, notifications, admin, storage, and jobs modules.
- `apps/web`: Next.js customer web portal.
- `apps/admin`: Next.js admin/staff dashboard.
- `apps/mobile/iSaveCloudApp`: Expo React Native app scaffold.

## Prerequisites

- Node.js 20+
- pnpm 9+
- Docker Desktop

## Start

```bash
corepack enable
pnpm install
copy .env.example .env
docker compose up -d
pnpm db:push
pnpm dev
```

## Common Commands

```bash
pnpm dev
pnpm build
pnpm lint
pnpm test
pnpm typecheck
pnpm db:generate
pnpm db:migrate
pnpm db:push
pnpm db:seed
```

This pack includes implementation scaffolding, mocked pages, service layers, Prisma schema, Docker, queues, storage abstraction, security utilities, and API route contracts. Configure real secrets, storage buckets, Stripe products, email/SMS providers, and deployment hardening before production.
