# iSaveCloud Mobile Industrial Upgrade

This upgrade adds production-style mobile modules:

- Family / Trusted Contacts
- Activity Log / Audit Timeline
- Settings Log / Security Preferences
- Support / Help Center / Tickets

## Added mobile files

- apps/mobile/app/(tabs)/family.tsx
- apps/mobile/app/(tabs)/activity.tsx
- apps/mobile/app/(tabs)/settings.tsx
- apps/mobile/app/(tabs)/support.tsx
- apps/mobile/src/services/mobile-modules.ts

## Added backend files

- apps/api/src/routes/mobile-modules.routes.ts
- apps/api/db/003_mobile_modules_upgrade.sql

## Updated files

- apps/mobile/app/(tabs)/_layout.tsx
- apps/api/src/index.ts

## Run database upgrade

```bash
psql "$DATABASE_URL" -f apps/api/db/003_mobile_modules_upgrade.sql
```

## Run backend

```bash
cd apps/api
npm install
npm run dev
```

## Run mobile

```bash
cd apps/mobile
npm install
npx expo start
```
