# Threat model

Assets: endpoint identity, event integrity, application files, encryption keys, disk-encryption
posture, backups, tenant data and incident evidence.

Threats: stolen device/account, malicious process, ransomware, agent tampering, forged telemetry,
replayed events, compromised API worker, KMS outage/key compromise, cross-tenant access,
unencrypted disk, corrupt ciphertext and compromised administrator.

Controls:
- Bind every event and encryption record to authenticated tenant/device identity.
- Treat endpoint telemetry as evidence, not unquestionable truth.
- Require signed agent events or an authenticated mutually authenticated channel in production.
- Enforce event IDs, timestamps, sequence numbers and replay protection.
- Keep private/wrapping keys outside application database and application process.
- Encrypt application-managed files with authenticated encryption and per-object data keys.
- Use OS-native full-disk encryption and verify state through trusted MDM/agent evidence.
- Never report an offline endpoint as protected merely because its last report was healthy.

Limitations:
- A powered-off, disconnected, reset, compromised-kernel or agent-removed endpoint may not report.
- Behavior-based ransomware detection can produce false positives and false negatives.
- Disk-encryption posture does not prove that a device is free of malware.
