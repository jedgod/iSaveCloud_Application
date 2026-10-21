# iSaveCloud Mobile Full Pack

Expo React Native mobile app + Express/PostgreSQL backend for:

- Register
- Verify email flow
- Login
- Free 30-day trial dashboard
- Device registration
- My Devices
- Recovery Device
- Family
- Activity Log
- Settings
- RevenueCat-ready billing hooks

## Run API

```bash
cd apps/api
cp .env.example .env
npm install
npm run dev
```

## Run Mobile

```bash
cd apps/mobile
cp .env.example .env
npm install
npx expo start
```

For Android emulator, use your host machine IP instead of localhost in `EXPO_PUBLIC_API_URL`.
Example:

```env
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000/api
```

## Database

Run:

```bash
psql "$DATABASE_URL" -f db/migrations/001_init.sql
```
