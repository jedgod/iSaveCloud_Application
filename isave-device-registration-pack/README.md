# iSaveCloud Device Registration Pack

Full-stack sample for the iSaveCloud **New Device Registration** screen shown in the reference image.

## Includes
- Next.js App Router page
- shadcn/ui-style components
- Tailwind CSS
- Two-ID validation dropdown workflow
- Auto-generated `ISC-D-xxxxxx-yy` device ID
- One-time secret code display pattern
- QR placeholder block
- Receipt/warranty section
- Security toggles
- Initial health scan
- NestJS backend
- Prisma schema for PostgreSQL
- DTO validation
- REST endpoints

## Web setup
```bash
cd apps/web
npm install
npm run dev
```

## API setup
```bash
cd apps/api
npm install
cp .env.example .env
npx prisma migrate dev --name init
npm run start:dev
```

## API endpoints
- `POST /devices/register`
- `GET /devices/:deviceId`
- `GET /devices`

## Important production note
On real iOS/Android devices, IMEI/ESN/serial access is restricted by platform policy. This pack uses auto-detected mock values with manual override for web/desktop registration.
