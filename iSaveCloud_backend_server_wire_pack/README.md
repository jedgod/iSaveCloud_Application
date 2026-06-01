# iSaveCloud Backend + Server Wire Connection Pack

This pack adds the missing connection layer between:

- `apps/api` backend server
- `apps/web` Next.js user portal
- `apps/mobile/iSaveCloudApp` Expo app
- shared API SDK
- environment variables
- Docker local services

## What this pack adds

```txt
Backend/server wiring:
├── API bootstrap with CORS, validation, Swagger, global prefix
├── Health endpoints
├── Auth endpoints contract
├── Files/upload endpoints contract
├── Vault endpoints contract
├── Billing endpoints contract
├── Sharing endpoints contract
├── Devices endpoints contract
├── Web Axios client + auth session wiring
├── Mobile API client + SecureStore token wiring
├── Shared SDK client
├── Environment templates
├── Docker Compose services
└── run scripts
```

## Install

```bash
pnpm install
```

## Start local infrastructure

```bash
docker compose up -d postgres redis minio
```

## Start API

```bash
pnpm --filter @isavecloud/api dev
```

## Start web

```bash
pnpm --filter @isavecloud/web dev
```

## Start mobile

```bash
cd apps/mobile/iSaveCloudApp
npx expo start
```

## API URLs

```txt
Web local:
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1

Expo web:
EXPO_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1

Android emulator:
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:4000/api/v1

Physical phone:
EXPO_PUBLIC_API_BASE_URL=http://YOUR_LAN_IP:4000/api/v1
```
