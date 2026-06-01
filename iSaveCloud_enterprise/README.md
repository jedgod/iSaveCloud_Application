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
- Docker Desktop (for PostgreSQL, Redis, and MinIO)

## Quick Start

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
pnpm dev         # run all app dev servers through Turborepo
pnpm build       # build all packages/apps
pnpm lint        # run lint scripts where available
pnpm test        # run test scripts where available
pnpm typecheck   # run typecheck scripts where available
pnpm db:push     # push Prisma schema
pnpm db:seed     # seed the API database
```

## Notes

- Workspace orchestration is handled by Turborepo (`turbo.json`) to keep setup fast and deterministic.
- This repository intentionally preserves the existing app code and behavior while improving setup reliability.
- Configure real secrets, storage buckets, Stripe products, email/SMS providers, and deployment hardening before production.
