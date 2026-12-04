# iSaveCloudApp_FS_NATIVE

Workspace for the iSaveCloud web application, API, and native mobile app.

## Local development services

| Service | Location | Default address |
| --- | --- | --- |
| Web application | `apps/web` | `http://localhost:3810` |
| Express API | `apps/api` | `http://localhost:4111` |
| Expo/Metro | `apps/mobile/iSaveCloudApp` | `http://localhost:8081` |
| PostgreSQL | Local PostgreSQL installation | Database from `apps/api/.env` |

The web and mobile applications both require the API to be running before sign-in will work.

## Prerequisites

- Node.js 20 or newer
- npm
- PostgreSQL with the database and credentials configured in `apps/api/.env`
- Android Studio/SDK and USB debugging for a physical Android device
- Xcode for a native iOS build

Install workspace dependencies once from the repository root:

```powershell
Set-Location C:\Users\cj_wo\OneDrive\Desktop\iSaveCloudApp_FS_NATIVE
npm install
```

Generate the Prisma client after installing dependencies or changing the Prisma schema:

```powershell
npm --workspace @isavecloud/api run prisma:generate
```

Normal API startup skips regeneration when the generated client already exists. This avoids Windows/OneDrive `EPERM` errors caused by replacing a Prisma engine file while it is in use.

## Launch the web application

Use two PowerShell terminals from the repository root.

### Terminal 1: start the API

```powershell
npm run api:start
```

Confirm the API is ready:

```powershell
Invoke-RestMethod http://localhost:4111/health
```

The response should contain `"ok": true`.

### Terminal 2: start Next.js

```powershell
npm run web
```

Open the login page on the development computer:

```text
http://localhost:3810/login
```

The root address, `http://localhost:3810`, redirects to `/login`.

To open the web application from a phone on the same Wi-Fi network, use the computer's IPv4 address instead of `localhost`. For the current development computer:

```text
http://10.0.0.176:3810/login
```

The phone and computer must be on the same network, and Windows Firewall must allow Node.js on the private network.

## Launch the mobile application on the Galaxy A03

The physical Android development build uses `127.0.0.1:4111` through the USB `adb reverse` tunnel. Emulators retain Expo/Android host discovery. Do not set a physical phone to `10.0.2.2`; that hostname only refers to the host computer from an Android emulator.

1. Connect the Galaxy A03 by USB and enable USB debugging.
2. Start the API in the first terminal:

```powershell
npm run api:start
```

3. In a second terminal, start the Galaxy launcher:

```powershell
npm run mobile:galaxy
```

The launcher starts Metro on port `8081` and applies both required USB routes:

```text
tcp:8081 -> tcp:8081  (Metro)
tcp:4111 -> tcp:4111  (API)
```

4. Open the installed **iSaveCloud** development build on the phone.

If the native development build is not installed yet, keep the API running and use another terminal:

```powershell
npm run android
```

Expo Go is not sufficient for this project because current Expo Go versions do not include Android remote-push support from `expo-notifications`. Use the installed iSaveCloud development build.

### Android emulator

Start the API, then run:

```powershell
npm run android
```

When Expo does not provide a development host, the mobile client automatically uses Android emulator host `10.0.2.2` with API port `4111`.

### iOS

On macOS, start the API and then run:

```powershell
npm run ios
```

For a physical iPhone, set `EXPO_PUBLIC_API_BASE_URL` to an HTTPS development/staging API or to the computer's reachable LAN address.

## Environment configuration

API settings are stored in:

```text
apps/api/.env
```

The local API currently uses:

```dotenv
PORT=4111
```

Mobile settings are stored in:

```text
apps/mobile/iSaveCloudApp/.env
```

The local mobile configuration should use a port without a hard-coded host. Physical Android builds then use the USB loopback tunnel, while emulators use their development host:

```dotenv
EXPO_PUBLIC_ENVIRONMENT=development
EXPO_PUBLIC_API_PORT=4111
```

Use `EXPO_PUBLIC_API_BASE_URL` only when an explicit staging or production endpoint is required. Restart Metro after changing any `EXPO_PUBLIC_*` value.

The web backend setting is stored in `apps/web/.env.local` and currently points to:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:4111/api
```

Browser requests use the Next.js `/api` proxy, so the API address is resolved by the development computer rather than by the phone's browser.

## Troubleshooting sign-in

### Mobile reports a network error

Confirm the API and Metro ports are listening:

```powershell
netstat -ano | Select-String ':4111|:8081'
```

Confirm the Galaxy USB routes:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" reverse --list
```

If either route is missing:

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb reverse tcp:8081 tcp:8081
& $adb reverse tcp:4111 tcp:4111
```

Restart Metro after editing the mobile `.env` file. A physical Android device must not use `10.0.2.2`.

### Web page appears blank

1. Open `http://localhost:3810/login` directly.
2. Confirm the web terminal reports `Ready` and a successful `/login` request.
3. Confirm the API health endpoint returns 200 on port 4111.
4. Hard-refresh the browser after the first Next.js compilation.
5. From another device, use the computer's IPv4 address, not `localhost`.

### Web sign-in returns 502 or a network error

Start the API and verify:

```powershell
Invoke-RestMethod http://localhost:4111/health
```

The web proxy checks its configured backend first and uses only the dedicated local API endpoints on port 4111.

### API fails with `EADDRINUSE`

Another process is listening on port 4111. Verify its identity before stopping it; the web port guard refuses to terminate unrelated listeners.

### Prisma reports `EPERM`

Stop running API processes before manually regenerating Prisma. Ordinary `npm run api:start` uses the existing generated client and does not replace the engine binary.

## Useful validation commands

```powershell
npm --workspace @isavecloud/mobile run typecheck
npm run web:build
npm test
```

The web development launcher checks port 3810 before startup and exits instead of terminating an unrelated service. Stop the identified listener or choose a different port explicitly.

## Key paths

- Mobile API resolution: `apps/mobile/iSaveCloudApp/src/services/api.ts`
- Galaxy launcher: `scripts/mobile-galaxy-launch.ps1`
- Web API proxy: `apps/web/app/api/[...path]/route.ts`
- Web authentication helpers: `apps/web/lib/auth.ts`
- API authentication routes: `apps/api/src/routes/auth.js`
- API startup: `apps/api/src/index.js`
- Prisma startup guard: `apps/api/scripts/ensure-prisma-client.cjs`
- Native app architecture and release runbook: `docs/NATIVE_ARCHITECTURE_AND_RUNBOOK.md`
