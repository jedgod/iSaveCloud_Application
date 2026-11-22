# Repository cleanup manifest (2026-11-22)

Scope: local analysis only. Nothing pushed, merged, deployed or migrated. Method: tracked-file inventory (`git ls-files`), reference search from the live surface (root, `apps/`, `packages/`, `scripts/`, `.github/`, `docs/`, root configs), and content comparison by git blob hash. Helper scripts were read-only.

Decision rules you set: keep `apps/api/db/migrations` as the proposed migration authority (subject to verification), keep the implementation used by the live `apps/api` runtime, no immediate deletion, `pnpm-lock.yaml` stays until npm is confirmed authoritative, the credentials file is sensitive.

## 1. Credentials file
- `users-sign-in-acct.txt`: git-ignored (`.gitignore` line 92), **never tracked, absent from all history** (`git log --all -- users-sign-in-acct.txt` is empty). Contents were not read or printed. It still sits on disk in plaintext: move it to a password manager and **rotate any account passwords it lists** before deleting it (owner action).
- `.env.example` contained a working-tree-only line holding the rotated RevenueCat key. It was moved (value not displayed) into the git-ignored `apps/api/.env.revenuecat.local` and `.env.example` was restored; `scripts/check-no-secrets.cjs` is clean again. The rotation itself and the revocation of the old key are done in RevenueCat by the owner; I did not call RevenueCat.

## 2. Migration sources (all present, three plus one)
| Location | Content | Runner found | Verdict |
|---|---|---|---|
| `apps/api/db/migrations/` | 5 SQL (MFA, advanced auth, parity, TOTP replay/lockout, RevenueCat billing) | `npm run migrate:mfa-hardening` and `migrate:advanced-auth-security` read these; the other three have **no runner script**; test helper `applyDbMigrations` applies all | **KEEP as authority** (your decision) |
| `apps/api/prisma/migrations/` | 14 Prisma migrations (recovery, backup, secure files...) | `prisma migrate`, test helper `applyRepoMigrations` | **KEEP**, baseline; must run before `db/migrations` |
| `migrations/` (root) | 2 SQL (`20260531_billing_industrial_v2`, `20260601_user_access_payment_flow`) | none; referenced by `docs/v8.1-backend-hardening.md` and a test comment as the source of `billing_events`/`revenuecat_webhook_events` | **MIGRATE** into `apps/api/db/migrations/` with a ledger (not done: moving files without a runner decision would hide the dependency) |
| lazy `CREATE TABLE IF NOT EXISTS` in code (`db.js initializeDatabase`, `ensureAuthColumns`, `ensureSessionSchema`, `ensureOwnershipDocumentSchema`, `totp-guard`, `operations-schema`...) | tables created on first use | the app itself | **MIGRATE** progressively; keep until each table is in a numbered migration |
| `apps/api/db/prepared-migrations/` | audit immutability + rollback | none (deliberate) | **KEEP**, not applied |
Needed before any consolidation: the real deployment runner and migration history (production fingerprint, still not supplied).

## 3. JS/TS duplicates in `apps/api`
Live entry: `apps/api/src/index.js` (package `main`, PM2, Dockerfile). `src/index.ts` (stale, open-CORS) was already removed.
Remaining TS-only tree (NestJS style: `app.module.ts`, `auth/`, `backups/`, `devices/`, `files/`, `recovery/`, `secure-sharing/`, `prisma/`, `db.ts`, plus `routes/*.ts` twins). Evidence it is not the runtime: no `tsconfig`/`nest-cli.json` in `apps/api`, no JS file requires those directories, nothing calls `NestFactory`. **Verdict: RETIRE candidate**, not removed here (it still documents the Prisma-based design; ask the owner). `routes/billing.routes.ts`, `police-report*.ts`, `recovery.routes.ts` twins: same verdict.

## 4. Lockfiles
`package-lock.json` is used by CI (`npm ci`), the Dockerfile (`npm ci`) and every verification run. `pnpm-lock.yaml`: only reference in live tooling is a Metro ignore pattern for `node_modules/.pnpm`; no `packageManager` field, no pnpm in CI/Docker/scripts. **Verdict: npm is authoritative; pnpm-lock.yaml is a RETIRE candidate but stays until you confirm no one installs with pnpm locally/EAS** (`eas.json` and `.easignore` were not exercised).

## 5. Top-level directories
Live (KEEP): `apps`, `packages`, `scripts`, `docs`, `.github`, `__tests__`, `infrastructure`, `android`, `ios`, `src` (root Expo entry imported by `App.tsx`), `server` (npm scripts `server`, `db:setup`), `backend` (compose file, README), `web` + `dist` (legacy webpack build: `web:legacy*`), `migrations` (see 2), `mobilepictures` (screenshots, unreferenced; keep until owner confirms).

**`isavecloud-downloadable-packs-professional` is a LIVE RUNTIME DEPENDENCY**: `apps/api/src/routes/billing.js` resolves `../../../../isavecloud-downloadable-packs-professional` to serve plan PDFs. **KEEP** (and a good reason the sweep was reference-based). A later change should move those PDFs under `apps/api/assets/` and update the path.

Pack directories, 27 other than the one above: **0 references from runtime, CI or scripts**; the only mention is `jest.config.js` where they are in `testPathIgnorePatterns`/`modulePathIgnorePatterns`. **None are byte-identical to the live tree (0% of files match `apps/`)**, so they are historical snapshots, not mirrors. Pack-to-pack overlap: `iSaveCloud-n`, `iSaveCloud-n1`, `iSaveCloud_gap_identified_pack-n2`, `isavecloud_variant_pages_patch` share 97-99% of files with each other; `iSaveCloud_final_left_pack`, `iSaveCloud_security_observability_compliance_reliability_pack`, `iSaveCloud_backend_server_wire_pack`, `iSaveCloud_production_hardening_pack` share 72-96%; `isavecloud-mobile-full-pack` and `-upgrade` share 89%.

| Pack | Files | Verdict | Evidence |
|---|---|---|---|
| `iSaveCloud_next_pack_v2-n3` | 2 | **DELETE (done in the cleanup commit)** | every file hash exists in `iSaveCloud/`; no references |
| the 4 near-identical `n / n1 / gap-n2 / variant_pages_patch` | 162-199 | ARCHIVE then delete after you review which one to retain | 97-99% mutual overlap; no references |
| `final_left / security_observability / backend_server_wire / production_hardening / next_code_phase` | 20-326 | ARCHIVE | 41-96% overlap with `final_left`; no references |
| `iSaveCloud`, `iSaveCloud_2`, `_5`, `_enterprise`, `_enterprise_4`, `_remaining_structure_pack`, `_final_platform_extension_pack` | 56-328 | ARCHIVE | unique or partly unique content (0-62% overlap) |
| `isave-device-registration-pack`, `isavecloud-billing(-industrial-v2)-pack`, `isavecloud-mobile-full-pack(-upgrade)`, `isavecloud-pages-pack`, `isavecloud_auth_pages_pack`, `isavecloud_format_protection_pack`, `isavecloud_mobile_remediation_pack`, `isavecloud-subscription-access-v1.0-v2.0-v7.0-v8.0` | 5-46 | ARCHIVE | unique content; the last one holds the v8.x subscription work, **check before removal** |
Only one pack met the strict test "every file also exists in a retained location". The rest are not confirmed duplicates, so they were **not deleted**. Safety net created: local branch `archive/legacy-packs-2026-11-22` at the pre-cleanup commit (unpushed). To finish the cleanup after review: `git rm -r <dirs>` plus the matching entries in `jest.config.js`, then re-run the suites.

## 6. Tracked artifacts already removed from the index (earlier commit)
Six stored upload blobs under `apps/api/storage/secure-files/` (they remain in history), dev logs, `tmp_*` images.

## 7. Root clutter (kept, owner decision)
About 40 `.txt` implementation packs and a few PDFs at the repo root; none referenced by code. Suggest moving to `docs/archive/` in the same staged step as the packs.
