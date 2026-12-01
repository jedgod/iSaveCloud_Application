# iSaveCloud MDM service

One device-management service for iOS/iPadOS (Apple MDM) and Android (Android Enterprise), behind the same account, plan and recovery model as the rest of iSaveCloud.

It is a NestJS service that joins the platform through four seams, and shares nothing else:

| Seam | How |
|---|---|
| **Identity** | Verifies the platform's own access tokens (`JWT_SECRET`), then checks the session, account state and step-up in `public.auth_sessions` / `public.users` on every request. A user's platform role grants no access to anyone else's devices. |
| **Data** | The platform PostgreSQL database, in its own `mdm` schema (tables, FKs to `public.users` / `public.devices`, row-level security). Identity, plan and billing are read from the canonical `public` tables, never copied. |
| **Subscriptions** | `EntitlementsService` reads the plan from `public.users` at queue time **and again at dispatch time**. |
| **Recovery / Evidence** | A transactional outbox relays signed events to `POST /api/internal/mdm/events` on the API (`apps/api/src/routes/mdm-bridge.js`), which updates Lost Mode sessions, recovery evidence and device trust. The API asks MDM to run a real device command through the caller's own bearer token. |

The web dashboard reaches it through `apps/web/app/api/mdm/[...path]` (a path allow-list; the device protocol is **not** exposed there) and `apps/web/app/devices/managed`.

## What it does

* **Apple**: User Enrollment (BYOD) and device enrollment (company), one-time profile download, per-device identity certificate issued by your identity CA and pinned by fingerprint, `Mdm-Signature` verification (CMS), strict plist parsing, APNs wake-ups, check-in and command polling, device-reported inventory.
* **Android**: enterprise binding, enrollment tokens with a work-profile or fully-managed policy, Pub/Sub push receiver (Google-signed OIDC), device state read back from the Android Management API, command dispatch and operation polling.
* **Commands**: a fixed catalog (`DeviceInformation`, `DeviceLock`, `EnableLostMode`, `DisableLostMode`, `PlayLostModeSound`, `RestartDevice`, `RetireDevice`, `EraseDevice`). No arbitrary provider request is ever accepted.
* **Honest capabilities**: each action is offered only from *verified* state (enrollment state, supervision, `DEVICE_OWNER`, freshness, ownership), and a queued action is never shown as applied.
* **BYOD privacy**: a personally owned device can never be locked, located, erased or marked supervised; only managed/work data can be removed. Minimal inventory, recorded consent, no serial number or unlock token kept.

## Run

```bash
cp .env.example .env            # then fill it in; see the comments in the file
npm install
npm run db:migrate              # checksummed, transactional, idempotent (mdm._migrations)
npm run build && npm start      # serves on PORT (default 3600; set PORT and the web app's MDM_SERVICE_URL if that port is taken)
npm test                        # unit + real-PostgreSQL integration suites
```

Node 20+, PostgreSQL 15+ (developed on 18), Redis 7+ in production. Prisma 5.22 is used to match the monorepo; the client is generated into `src/generated/client` so it never replaces the platform API's client.

> **Windows / OneDrive:** installing the dependencies inside a OneDrive-synced folder can fail partway (the platform's launcher notes warn about this too). Install outside OneDrive and link `node_modules`, or work from a non-synced checkout.

## Layout

```
prisma/migrations/        SQL source of truth (applied by scripts/apply-migrations.js)
prisma/schema.prisma      typed client view of the same schema
src/platform/             platform auth guard, bridge client
src/entitlements/         plan -> feature enforcement
src/mdm/domain/           command catalog and capability rules (pure functions)
src/mdm/apple/            plist, Mdm-Signature, identity CA, enrollment profile, APNs, protocol
src/mdm/android/          Android Management API port/adapter, policies, Pub/Sub receiver
src/mdm/commands/         command creation, approvals, lifecycle, dispatcher, queue
src/mdm/workers/          BullMQ worker, expiry/reconciliation/outbox sweeps
src/common/               tenant-scoped DB access, audit chain, outbox, envelope encryption, secrets
test/unit, test/integration
docs/                     ENDPOINTS, SECURITY, PLATFORM_MATRIX, RUNBOOK, PRODUCTION_CLOSURE, RELEASE_CERTIFICATION
```

Read **`docs/RELEASE_CERTIFICATION.md`** before calling a deployment production-ready: it separates what is verified by tests from what only real Apple/Google provisioning and real devices can prove.
