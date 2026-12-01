# Real-device certification

This is the procedure and tooling for the one thing the automated suite cannot prove: that the service behaves correctly with **real Apple and Google infrastructure and physical devices**. It closes the open gates in `RELEASE_CERTIFICATION.md` §2 items 1, 3 and 5 only when a person has run it on real hardware and the signed report says `PASSED`.

> The harness in this repository has been tested only against a simulated API (`test/unit/certification.spec.ts`). Nothing here is evidence about real devices until it has been run on them.

## What it does and does not do

* Drives the **public user API** (the same one the dashboard uses) with a dedicated test account. It never touches the database, the device protocol, or provider credentials.
* Automated steps read back server state (a command counts only when the device really answered `ACKNOWLEDGED`; "queued" and "sent" are not success).
* Steps only a person can judge (what is on the screen, whether personal data survived) are **operator attestations**. Without them the verdict is `INCOMPLETE`, never `PASSED`.
* Each step is hash-chained to the previous one; the finished report can be HMAC-signed with `CERT_REPORT_KEY`. Editing or deleting a step is detectable (`verifyReport`).
* It acts only on devices it saw enroll during the run, and credentials (enrollment URLs, tokens, QR codes, authorization) are redacted from the report.

## Safety rules (enforced in code)

1. **No production.** A non-loopback target must be `https`, listed in `CERT_ALLOWED_HOSTS`, absent from `CERT_FORBIDDEN_HOSTS`, and retyped with `--confirm-environment <host>`. Put the production host in `CERT_FORBIDDEN_HOSTS` permanently.
2. **No erase by default.** `EraseDevice` is attempted only with `--allow-destructive` **and** `--erase-phrase "I AM ERASING A TEST DEVICE"`, and only for company-owned classes. Even then it is held for a *different* approver; the harness checks that self-approval is refused and does not approve it.
3. **Dedicated hardware and accounts.** Use devices and a Managed Apple ID / Google enterprise that exist only for testing. A personal-class run must never use someone's real phone with data you care about.
4. **Rehearsals are labelled.** `--rehearsal` (loopback only) stamps the report `REHEARSAL: NOT EVIDENCE`.

## Prerequisites (approvals the operator must obtain; nothing here was provisioned)

| Item | Needed for |
|---|---|
| Staging deployment of the service with a public HTTPS URL (`PUBLIC_MDM_BASE_URL`) reachable by Apple and Google | all |
| Apple MDM push certificate (from the organisation's Apple account), identity CA, APNs key in the secret manager | iOS |
| Managed Apple ID for the test person (Apple Business/School Manager) | iOS BYOD |
| A supervised iOS test device (Apple Configurator; ADE is not implemented) | iOS supervised |
| Google Cloud project with the Android Management API, a bound enterprise, Pub/Sub push subscription to `/api/mdm/android/events` | Android |
| A factory-reset Android device for fully managed (QR at setup); any Android device for work profile | Android |
| Two test platform accounts (second one optional, used for the cross-tenant check) on a paid plan with device management | all |
| A step-up-capable test account (the harness pauses and asks you to confirm in the app) | all |

## Running a class

```bash
export CERT_ACCESS_TOKEN=<test account access token>      # or CERT_TOKEN_FILE=<file re-read on each call>
export CERT_ALLOWED_HOSTS=mdm.staging.example.com
export CERT_FORBIDDEN_HOSTS=mdm.example.com               # production
export CERT_REPORT_KEY=<operator-held signing key>
npm run certify -- --target https://mdm.staging.example.com --confirm-environment mdm.staging.example.com \
  --device-class ios-supervised --operator "Name" --device "iPhone 15, iOS 18.2 supervised" --interactive
```

Classes: `ios-byod`, `ios-supervised`, `android-work-profile`, `android-fully-managed`. Run all four. For an unattended re-run, record attestations in a file (`{"S04": {"result": "pass", "operator": "Name", "note": "..."}}`) and pass `--attest file.json`. Reports are written to `certification/reports/` (`.json` signed evidence and `.md` summary); they are git-ignored, so archive them with the release record.

## Steps

| Step | Kind | Verifies |
|---|---|---|
| S01 | auto | Service healthy; no provider credential expired/near expiry |
| S02 | auto | Test plan entitles management and is not lapsed |
| S03/S04 | auto + operator | Versioned consent text exists, and what the person sees states what is and is not managed |
| S05 | auto | Enrollment issued (step-up honoured); credential never recorded |
| S06 | operator | Enrollment performed on the physical device |
| S07/S08 | auto | A new device appears with the requested ownership/platform and becomes `ACTIVE` through a real check-in |
| S09 | auto | Capabilities match the class (BYOD: every device-wide control `blocked_byod`; company: offered) |
| S10/S11 | auto + operator | BYOD: erase/lock/lost mode refused when asked directly; the person can leave and personal data is intact |
| S12/S13 | auto | Inventory round-trips through the real device; no personal-data fields; no serial on personal devices |
| S14 | auto | Idempotency-Key does not create a second command |
| S15 | auto | A second account cannot read or command the device (needs `CERT_OTHER_ACCESS_TOKEN`; skipped otherwise) |
| S16-S19 | auto + operator | Company: Lost Mode on and off acknowledged by the device and visible on it |
| S20 | auto | Company: erase is held for a different approver (only with the destructive flags) |
| S21 | operator | Offline device receives the command only after a genuine check-in (wake-up is not trust) |
| S22/S23 | auto + operator | Retire removes management; device no longer commandable; personal data intact |

A step that fails during enrollment (S05, S07, S08) skips the rest, so nothing runs against an unverified device. `skipped` steps (no second account, no destructive flags) keep the run honest but mean those checks still need doing once.

## Exit criteria

A device class is certified when its report: verdict `PASSED`, signed, with **no skipped step that the closure gate requires** (S15 and, for company classes, S20 must be run at least once across the matrix), and archived. All four classes must pass for gates 1, 3 and 5. Gates for ADE, independent security review, privacy/legal review and operations (alerts, backups, load/DR) are separate and are not touched by this tool.
