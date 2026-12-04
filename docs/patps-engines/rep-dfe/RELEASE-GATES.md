# Production release gates

- [ ] Verify actual Prisma schema, identifiers and migration conventions.
- [ ] Device events are cryptographically authenticated by enrolled agent credentials.
- [ ] Event replay protection and sequence-gap handling are implemented.
- [ ] Event ingestion is tenant-isolated and rate-limited.
- [ ] Durable storage commits before event acknowledgement.
- [ ] Alert and incident pipeline survives Redis outage.
- [ ] Native agents are signed, notarized where required, least-privilege and update-secure.
- [ ] Agent uninstall/tamper signals are tested on physical devices.
- [ ] False-positive and false-negative behavior is measured against a documented corpus.
- [ ] AES-GCM test vectors and tamper tests pass.
- [ ] KMS/HSM wrapping and rotation are tested; app database contains no plaintext keys.
- [ ] Backup restore includes wrapped-key recovery and key availability checks.
- [ ] Disk posture is collected from trusted platform evidence, not user-submitted claims.
- [ ] Windows, macOS, Linux, Android and iOS/iPadOS support claims are individually validated.
- [ ] Privacy notice, telemetry minimization, retention and consent are reviewed.
- [ ] Penetration test and independent security review completed.
- [ ] Automated containment and remote wipe remain disabled until separately certified.
