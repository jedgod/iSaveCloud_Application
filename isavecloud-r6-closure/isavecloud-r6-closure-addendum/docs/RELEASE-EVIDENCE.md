# R6 evidence and approval matrix

| Gate | Evidence required | State |
|---|---|---|
| Android full APK | clean `assembleDebug`, signed artifact digest, emulator and physical-device test logs | OPEN |
| iOS app | Xcode scheme build, Apple Developer entitlements, physical iPhone App Attest challenge and assertion tests | OPEN |
| Platform verification | Google/Apple official trust config, valid/invalid/revoked/freshness tests | OPEN |
| Agent signatures | canonical route mapping, replay/nonce, cross-user and compromised-device tests | OPEN |
| Staff disputes | RBAC, step-up, CSRF, independent reviewer, audit, no direct ownership transfer | OPEN |
| KMS | managed asymmetric key, least privilege, sign/verify, scheduled job, alerts, key rotation | OPEN |
| Migration | fingerprint, drift report, disposable rehearsal, rollback rehearsal, approved order | OPEN |
| CI | clean `npm ci`, API/web/mobile, Android/iOS build, secret scan, audit and signed artifact | OPEN |
| Operations | Redis, capacity, RTO/RPO, monitoring, incident playbooks | OPEN |
| Independent security review | third-party findings, remediation and re-test | OPEN |

Release remains NO-GO until all required evidence is reviewed and formal approval recorded. No code package can substitute for real trust anchors or signing credentials.
