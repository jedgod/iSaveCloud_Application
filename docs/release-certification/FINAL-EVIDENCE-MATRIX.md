# iSaveCloud final evidence matrix (working draft, 2026-11-25)

Status key: PASS needs supporting evidence in this folder. Nothing below is PASS because no release candidate exists yet.
Release verdict: **PRODUCTION NO-GO**.

| Gate | Evidence on file | Status | Remaining |
|---|---|---|---|
| Fresh full API regression on the release candidate | Baseline on 03ec198: 47 suites, 809 passed, 0 failed, 0 skipped (TEST-RESULTS.json). Not the final candidate. | PARTIAL | Re-run on the final candidate SHA |
| Web / mobile typecheck | Exit 0 at 03ec198 (commands not recorded) | PARTIAL | Re-run, record commands |
| Clean web build / clean Android build | none this session | NOT RUN | `next build`; `gradlew clean assembleDebug` after the NFC dependency |
| R6 Android attestation | synthetic chains (v84/v86) | PARTIAL | genuine Google roots, real device |
| R6 Apple App Attest | none | NOT RUN | signed iOS build, real iPhone |
| R6/R7 migrations | applied to disposable DBs in tests | PARTIAL | `rehearse:r6-migrations`, rollback rehearsal |
| R7 checkpoint integrity | unit tests 11/11 (baseline run) | PARTIAL | real KMS, live chain |
| R8 unified locations | v87-v89 pass in baseline | PARTIAL | release-candidate regression, browser |
| R8.3 registration location | v91 27/27, v94 27/27; paired scan labelled "Registration QR scan location - reported by the scanning phone; not confirmed as the registered device's location" | PARTIAL | privacy/legal review, physical retest |
| R8.4 device image catalog | v92 27/27; v94: arbitrary stored URLs ignored, bundled assets only (API, web, mobile) | PARTIAL | physical retest on candidate |
| R8.4 ownership photographs | v92/v93 pass; real phone upload reported earlier | PARTIAL | transfer/deletion lifecycle on device |
| R8.4 malware protection | real ClamAV 8/8 reported earlier (not re-run here) | PARTIAL | staging infrastructure |
| R8.5 ownership transfer | backend commit f4a2be8; v95 14/14 (initiation, MFA, replay, expiry, blocks, quota, enrollment completion, rollback, accept/cancel concurrency, terminal immutability) | PARTIAL | web/mobile UI, notifications, session/grant/stream revocation, physical-device transfer, transfer vs recovery-command race test, full regression |
| R8.6 NFC pairing | dormant JS service only | NOT RUN | dependency, native build, LG tag test |
| Redis certification | none | NOT RUN | multi-instance, failover |
| Capacity certification | none | NOT RUN | load evidence |
| Independent security review | none | NOT RUN | sign-off |
| Privacy and retention legal review | none | NOT RUN | sign-off |
| Production rollback rehearsal | none (ROLLBACK-PROCEDURE.md is unrehearsed) | NOT RUN | rehearsal |
| Explicit production approval | not granted | BLOCKED | |

Reported figures from earlier phases (v91 27, v92 27, v93 10, IDRIMS unit 16, v82 52, operations 95, device registration 34, real Chrome 25, USB phones 9, real ClamAV 8 = 303) are historical, from separate runs, and are not a combined regression. v91-v94, IDRIMS unit, v82, operations and device registration were also part of the 03ec198 baseline above.
