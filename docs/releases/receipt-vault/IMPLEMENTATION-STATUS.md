# Smart Receipt Vault & AI Receipt Triage: implementation status

Source: *iSaveCloud AI Receipt Intelligence Implementation Guide* (the repository-targeted Express section, plus sections 2–20).
Status: **implemented on `feature/r7-android-lock-delivery`. Not committed. Migration not applied to any shared database.**

## What is built

| Guide item | Where | Notes |
|---|---|---|
| Data model (receipts, jobs, audit, analyses, identifier matches) | `apps/api/db/migrations/20261212_receipt_vault.sql`, rollback in `db/rollback/` | Raw SQL (this API uses `pg`, not Prisma/NestJS). Idempotent. `device_id` is optional, so a receipt can exist before or without a device. |
| Private storage | `apps/api/src/receipts/storage.js` | `local` (default) or `s3`. Bytes are AES-256-GCM encrypted with `FILE_ENCRYPTION_KEY` before they are stored; S3 also requests SSE. Storage keys are random and never sent to clients. |
| Safe intake, hashing | `src/receipts/service.js` `createReceipt` | Magic-byte type detection plus image/PDF structure check (reuses `inspectOwnershipFile`). SHA-256 of the exact upload. Same file in the same account → 409 with the existing id. The same file in another account is accepted and not disclosed. |
| Malware scan (fail closed) | `src/receipts/worker.js` | Reuses the ClamAV client `lib/malware-scan.js`. Infected → `REJECTED_MALWARE` and file deleted. Scanner error → retry with backoff, then `FAILED`. **Production with scanning off holds receipts; it never releases them unscanned.** Development with scanning off → `NOT_SCANNED`. |
| Durable worker | `src/receipts/worker.js` | `FOR UPDATE SKIP LOCKED`, lease token fencing every write, stale-lease reaper, exponential backoff, 5 attempts. Starts in-process from `index.js` (`RECEIPT_WORKER_ENABLED=false` turns it off) or standalone with `node src/receipts/worker.js` (handles SIGTERM). |
| OCR / extraction (provider-agnostic) | `src/receipts/ocr.js` | PDFs use the existing text layer (pdf-parse), and nothing leaves the server. Images go through `registerOcrProvider()`; **none is registered**, so images are `OCR_UNAVAILABLE` and the owner types the details. |
| AI triage | `src/receipts/analysis.js` | Rule-based, schema-validated: missing fields, subtotal+tax≠total, negative amounts, future dates, non-ISO currency, duplicates. Output that claims fraud, forgery, theft or a device action is rejected, and every finding needs an evidence reference. Each run is stored with provider, model, schema version and input/output hashes. A failed analysis never blocks manual review. |
| Duplicate detection | service + `receiptFingerprint` | Exact: SHA-256 → 409. Near: a normalized merchant, number, date, currency and amount fingerprint (indexed column) → a "possible duplicate" suggestion only. The owner can dismiss it; nothing is deleted. |
| Review / confirm | `PATCH /receipts/:id/review` | Every field is validated. Provenance per field records whether it was read and confirmed or entered by the owner. Only the last four card digits are allowed. Warranty and return dates are stored. |
| Purchase-to-device linking | `POST/DELETE /receipts/:id/link-device` | Only the owner's own devices, only after review. IMEI hashes (the same keyed HMAC as device registration) **suggest** devices. **A link never changes ownership, verification or trust state, and never authorizes a device command.** |
| Evidence chain | `src/receipts/audit.js` | Per-account hash chain. Append-only DB trigger. `verifyReceiptAuditChain()`. Events: uploaded, scanned, extracted, analyzed, reviewed, linked/unlinked, duplicate reviewed, downloaded, deleted, rejected, failed, retention expired. |
| Authorization | router + service | Every query is scoped to the account. Other accounts' receipt and device ids return 404. Delete needs recent authentication. Download only after the scan passes, as an attachment with `nosniff` and a sandbox CSP. |
| Subscription | `billing/plan-limits.js`, router mount | Monthly upload quota is enforced under an advisory lock; deleted receipts still count. `GET /receipts/quota`; `receiptUploadsPerMonth` in `/subscriptions/entitlements`. Mounted **after** the trial gate: an expired trial can still list and download, but cannot upload, review, link or delete (402 `TRIAL_EXPIRED`). |
| Retention | `src/receipts/retention.js` | Soft-deletes receipts past `retention_until` unless they are under a legal hold, removes their files, and keeps the rows and audit trail. Re-sweeps files whose deletion failed. |
| Web | `apps/web/app/receipts/page.tsx`, `features/receipts/receipts.api.ts` | Upload, status polling while scanning, review form (suggested vs confirmed), findings and limitations, duplicate dismissal, attach to device (IMEI-match hint), download, delete, history. Linked from the Secure Vault header. |
| Mobile | `apps/mobile/iSaveCloudApp/src/features/receipts/receipt.service.ts` | `uploadReceipt` (camera, gallery or file; native multipart with token refresh), list, get, review, link, quota. **No screen is wired yet.** |

## Routes (`/api` and `/api/v1`)

`POST /receipts` (multipart `file`, `source` = CAMERA | GALLERY | FILE_UPLOAD) → 202 ·
`GET /receipts` · `GET /receipts/quota` · `GET /receipts/:id` · `GET /receipts/:id/file` ·
`PATCH /receipts/:id/review` · `POST /receipts/:id/dismiss-duplicate` · `POST|DELETE /receipts/:id/link-device` · `DELETE /receipts/:id`

EMAIL and MERCHANT_API sources are refused on the client route. They are reserved for a server-side connector that has verified the sender.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `FILE_ENCRYPTION_KEY` | none (uploads answer 503) | Existing 32-byte base64 file key, also used for receipts |
| `RECEIPT_STORAGE_DRIVER` | `local` | `local` or `s3` |
| `RECEIPT_STORAGE_ROOT` | `<cwd>/storage/receipts` | Local driver directory |
| `RECEIPT_S3_BUCKET` (+ existing `OBJECT_STORAGE_*` / AWS chain) | none | S3 driver |
| `MALWARE_SCAN_MODE`, `CLAMAV_HOST`, `CLAMAV_PORT`, `MALWARE_SCAN_TIMEOUT_MS` | `clamd` in production, otherwise `off` | Existing scanner. The guide's `RECEIPT_SCANNER_URL/TOKEN` are not used; this repo already has a clamd client. |
| `RECEIPT_OCR_PROVIDER` | none | Name of a registered image OCR provider |
| `RECEIPT_WORKER_ENABLED`, `RECEIPT_WORKER_INTERVAL_MS`, `RECEIPT_JOB_MAX_ATTEMPTS`, `RECEIPT_JOB_LEASE_MS` | on, 5000, 5, 300000 | Worker |
| `DEVICE_IDENTIFIER_HMAC_KEY` | required in production | Existing key; must match device registration for IMEI suggestions |

## Tests

- `apps/api/test/receipt-analysis.unit.test.js` (25): extraction, Luhn and masking, confirmation validation, fingerprint, triage, output-schema refusal of fraud and device-action claims.
- `apps/api/test/receipt-vault.integration.test.js` (16, throwaway PostgreSQL):
  - encrypted storage and quarantine;
  - real PDF text extraction (in a child process, because pdf.js cannot load inside Jest's VM);
  - hashed and masked identifiers, and the IMEI device suggestion;
  - cross-account isolation;
  - exact and near duplicates;
  - review provenance; linking without an ownership change;
  - image without OCR;
  - infected / scanner outage / max attempts;
  - production scanner-off hold;
  - SKIP LOCKED, stale lease and lease fencing;
  - quota; source spoofing; 413/415;
  - recent auth, legal hold and delete;
  - audit chain append-only and tamper detection;
  - retention; rollback.
- Regression: Lost Mode unit and integration, billing-reconcile, trial-lifecycle, malware-scan, migrations-encoding, ownership-documents, upload-scan-routes, v112, v113, v81 billing and entitlements all pass. Web and mobile typecheck clean for the new files.

## Not done (needs a decision, a provider or infrastructure)

1. **Image OCR.** No provider is registered. Sending receipt images to an external OCR/AI service needs owner consent UI and a privacy review first (guide §17). Until then, photos are stored and the owner types the details.
2. **Model-based analysis.** Only the rule set is implemented. A model adapter must pass `validateAnalysisResult` and must not receive unmasked card or contact data.
3. **Email and merchant intake (§13).** Not built: forwarding aliases, webhook signature verification, replay protection, raw MIME preservation, and Gmail/Outlook OAuth. The source values and the connector flag in `createReceipt` are reserved for it.
4. **Quotas are proposed** (Free 10, Basic 50, Pro 200, Enterprise unlimited uploads a month) and need product sign-off. They are not yet shown on the billing page.
5. **Retention periods** are not defined; `retention_until` is unset, so receipts are kept until the owner deletes them. The job has no scheduler entry yet.
6. **Not built:** warranty and return reminders (dates are stored, no notifications), insurance/recovery evidence-pack export, organization/family scope, mobile screens, search beyond list/filter, PDF page and pixel limits beyond the existing sharp/pdf-parse checks.
7. **Production prerequisites:** a ClamAV service, an S3 bucket (or a persistent volume for `local`), applying the migration after a rehearsal, an OCR benchmark, and a restore drill.
