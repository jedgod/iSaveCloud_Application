# iSave Cloud Monorepo

Enterprise starter scaffold for **iSave Cloud**: a secure device identity vault, theft-recovery evidence platform, encrypted cloud/vault storage, user web portal, admin console, and NestJS/PostgreSQL backend.

## Apps

- `apps/api` - NestJS backend with Prisma + PostgreSQL
- `apps/web` - Next.js user portal with shadcn-style UI components
- `apps/admin` - Next.js admin/support dashboard
- `apps/mobile/iSaveCloudApp` - Expo React Native structure/stubs

## Core backend modules

- Auth + JWT + 2FA-ready model
- Users + RBAC roles
- Devices and encrypted identifiers
- Location logs
- Theft mode incident workflow
- Recovery reports and evidence timeline
- Cloud files, vault items, sharing links, backup jobs
- Notifications, subscriptions, uploads, audit logs

## Run locally

```bash
pnpm install
pnpm docker:up
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm --filter @isavecloud/api dev
pnpm --filter @isavecloud/web dev
pnpm --filter @isavecloud/admin dev
```

API runs on `http://localhost:4000/api/v1`.
Web runs on `http://localhost:3000`.
Admin runs on `http://localhost:3001`.

## Important platform limitation

iSave Cloud should not promise universal remote lock, wipe prevention, or unlimited real-time tracking. Consumer iOS/Android restrict these capabilities. The product should position those areas as native-protection guidance, last-known-location logging, and recovery evidence workflows.
