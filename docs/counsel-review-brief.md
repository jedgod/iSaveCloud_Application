# Counsel review brief (engineering facts for legal review)

Purpose: give qualified counsel an accurate, code-derived description of what the product does so the review in `LEGAL_REVIEW_REQUIRED.md` can start. This is not legal advice and does not state that any requirement is met. Engineering cannot perform this review.

## What the product collects and does
| Topic | What the system does (from the code and docs) | Question for counsel |
|---|---|---|
| Precise device location | Devices report location points; location history is stored; users can erase it (`DELETE /account/location-history`, step-up protected, audited) | Lawful basis and consent wording; retention period; minors; cross-border transfer |
| Remote device control | Lock, freeze, wipe, lost mode via the device agent; commands authorized server-side with recent step-up and audited | Consent from the device holder vs the account holder; shared or second-hand devices; liability for wrongful wipe |
| Law-enforcement / police report | Police-report generator and an evidence export, gated by `police-report-gate` | Who may request; attestation text; disclosure to third parties; misuse by a stalker or abuser; retention |
| Ownership documents and ID images | Receipts, invoices, warranty cards, ID photos stored; optional OCR (external OCR is **off** by default: `OCR_EXTERNAL_ENABLED=false`) | Special-category data; OCR subprocessor terms before enabling; storage region |
| Backups and file vault | Encrypted file storage and backups, malware scanning on all upload routes when `MALWARE_SCAN_MODE=clamd` | Encryption export classification; data-loss disclaimers; recovery limits |
| Account export and deletion | Export and deletion endpoints with step-up; deletion marks `account_deleted_at` | Deletion vs legal-hold (a legal-hold library exists); timelines |
| Subscriptions | RevenueCat billing, trials, store entitlements | Auto-renewal disclosures, refund and cancellation terms, regional pricing and tax |
| Authentication data | Password hashes (scrypt), TOTP secrets (encrypted), recovery codes, sessions, IP and user agent, audit logs | Privacy notice coverage of security logging; log retention |
| Age | No age gate verified in this review | Minimum age and parental consent by region |
| Analytics / push | Expo push tokens, client telemetry route | Notice and consent, opt-out |

## Documents to produce or approve (owner and counsel)
Privacy policy, terms of service, location and device-control consent text, data-processing inventory, subprocessor list (cloud host, RevenueCat, push provider, any OCR provider), retention schedule, DPA template, law-enforcement request policy, store listing claims (privacy labels, data safety form), encryption export statement.

## Facts counsel should not assume
- Production configuration, retention jobs and the production database were not examined.
- Policy pages exist in the web app (`/privacy`); their legal sufficiency is unreviewed.
- No penetration test or independent security review has been completed; one is being done manually by the owner.
- Controls are described as implemented in code and tested on disposable databases only.
