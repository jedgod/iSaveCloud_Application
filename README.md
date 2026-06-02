# iSaveCloudApp_FS_NATIVE

Workspace for iSaveCloud web, API, and mobile surfaces.

## Current Local Dev Topology

- Web app (Next.js): `apps/web` on `http://localhost:3800`
- API server (Express): `apps/api` on `http://localhost:4000` (or `3801` fallback)
- Database: PostgreSQL (default local DB `isavecloud`)

## Quick Start (Windows PowerShell)

1. Install dependencies from workspace root:

```powershell
npm install
```

2. Start API (recommended explicit env):

```powershell
$env:PORT='4000'
$env:DATABASE_URL='postgresql://isavecloud:Etikese1986@localhost:5432/isavecloud'
npm.cmd --prefix .\apps\api start
```

3. Start web app in another terminal:

```powershell
npm.cmd --prefix .\apps\web run dev
```

4. Open:

```text
http://localhost:3800/login
```

## Backend Notes

- Web auth/api proxy supports backend failover between `3801` and `4000`.
- API startup includes DB compatibility bootstrap in `apps/api/src/db.js`.
- If Prisma prompts for destructive changes, review carefully before accepting.

## Verified Auth + Plan Flow

The following flow is currently validated in local runtime:

1. Register account
2. Verify email
3. Login
4. Entitlements return `free`
5. Dashboard loads
6. Free plan route policy enforces upgrades:
   - `/backup` -> upgrade `basic`
   - `/sharing` -> upgrade `pro`
   - `/vault` -> upgrade `basic`
   - `/admin` -> upgrade `enterprise`
7. Device hard limit enforcement (API):
   - first device create: `201`
   - second device create on free: `402 Device limit reached`

## Key Paths

- Web middleware and route policy: `apps/web/middleware.ts`
- Web API catch-all proxy: `apps/web/app/api/[...path]/route.ts`
- Auth cookie helpers: `apps/web/lib/auth-cookies.ts`
- API auth routes: `apps/api/src/routes/auth.js`
- API entitlements: `apps/api/src/routes/me.js`
- API device limits: `apps/api/src/routes/devices.js`
- API billing routes: `apps/api/src/routes/billing.js`

## Mobile App

Mobile app package exists under `apps/mobile/iSaveCloudApp`.

Typical startup:

```powershell
Set-Location .\apps\mobile\iSaveCloudApp
npm run start
```

Then run target:

```powershell
npm run android
```

```powershell
npm run ios
```

## Troubleshooting

- If web login/API calls return `502`, confirm API is running on `4000` or `3801`.
- If routes redirect to `/login` after login, verify auth cookies are present and API is reachable.
- If DB/schema issues appear (for example missing `devices`), ensure API startup ran with valid `DATABASE_URL` and check `apps/api/src/db.js` bootstrap logs.
