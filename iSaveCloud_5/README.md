# iSaveCloud Frontend Wiring Pack

This pack connects the user-facing Next.js web portal and Expo mobile app to the iSaveCloud backend modules for authentication, files, uploads, secure vault, sharing, devices, billing, backups, and account settings.

## Drop-in layout

Copy these files into your existing `iSaveCloud/` monorepo and keep your backend pack running.

## Standalone workspace run

If you use this folder directly as a workspace:

```bash
corepack enable
pnpm install
pnpm dev:web
```

Run mobile in a separate terminal:

```bash
pnpm dev:mobile
```

## Required environment

### apps/web/.env.local

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api
NEXT_PUBLIC_APP_NAME=iSaveCloud
```

### apps/mobile/iSaveCloudApp/.env

```env
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:4000/api
```

For a real phone, replace `10.0.2.2` with your computer LAN IP, for example:

```env
EXPO_PUBLIC_API_BASE_URL=http://192.168.1.20:4000/api
```

## Web install

```bash
cd apps/web
pnpm install
pnpm dev
```

## Mobile install

```bash
cd apps/mobile/iSaveCloudApp
pnpm install
npx expo start
```

## API endpoints expected

This pack expects your backend to expose:

```txt
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/refresh
POST   /api/auth/logout
GET    /api/auth/me
GET    /api/files
POST   /api/files/folders
DELETE /api/files/:id
POST   /api/uploads/presign
POST   /api/uploads/complete
GET    /api/vault/items
POST   /api/vault/unlock
POST   /api/vault/items
GET    /api/sharing/links
POST   /api/sharing/links
DELETE /api/sharing/links/:id
GET    /api/devices
DELETE /api/devices/:id
GET    /api/billing/plans
GET    /api/billing/subscription
POST   /api/billing/checkout
GET    /api/backups/jobs
POST   /api/backups/jobs
GET    /api/settings/security
PATCH  /api/settings/security
```
