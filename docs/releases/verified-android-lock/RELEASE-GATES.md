# Release gates: verified remote lock

Last updated with commit `c2b3715` plus the migration validation commit that follows it.

| # | Gate | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Server API tests | Passed | 15 suites, 113 tests against PostgreSQL (real R7 code on throwaway databases). |
| 2 | Database migration | Validated on disposable databases. Not applied to any shared database. | `MIGRATION-VALIDATION.md` |
| 3 | Android build and signing | Build passed. Signer verified against the real server verifier. Hardware backing not demonstrated. | 17 JVM tests and 4 emulator instrumentation tests. See `HARDWARE-KEY-SIGNING.md`. Server now supports the separately registered agent app and device-key authentication (synthetic attestation in tests). Enrollment screen and client written (27 JVM tests; emulator correctly refuses without secure hardware). Open: a physical device, real Google attestation, and a signed request from the app to a running server. |
| 4a | Physical enrollment and signed request | Passed on a test server with a debug-signed test identity (TEE key, no StrongBox, no release identity) | `DEVICE-TEST-REPORT.md` |
| 4b | Native lock on a managed Device Owner device | Passed: local physical-device test (2026-12-03). LG LM-X320, Android 10, debug-signed agent provisioned as Device Owner. Confirmed: Device Owner status, secure credential, Android's keyguard showing after `lockNow()`, existing PIN unchanged (owner unlocked by hand). Local only: no server, no signed R7 round trip, not a release-signed build. | `DEVICE-TEST-REPORT.md` (Physical native lock section) |
| 4c | Anti-theft hardening policy | Implemented; emulator verified under Device Owner. Physical device pending. | `ANTI-THEFT-HARDENING.md` |
| 4d | Web-initiated remote lock (agent-reported Device Owner) | Code milestone: implemented and tested (server, agent, web). Emulator: passed 2026-12-05 with software attestation, all ten steps, after two agent fixes found by the run. Physical device: passed 2026-12-05 on an LG LM-X320 (Android 10) with hardware attestation, online and offline-then-online, debug-signed agent, after one server fix. Gate closed: the web page itself and a release-signed build are still to run. | `ANDROID-DEVICE-OWNER-LOCK-STATUS.md` |
| 5 | Per-device capability display | Not started | |
| 6 | Apple MDM | Future | Needs a real MDM service, APNs, Apple enrollment and command delivery. |

Until gates 3 and 4 pass, a lock reported by a device is stored as acknowledged but never as verified in production use, and no document in this folder claims a device was locked.

Artifacts still to be written: `ANDROID-BUILD-REPORT.md`. `DEVICE-TEST-REPORT.md` covers enrollment only, not locking.
