# Threat model and security invariants

## Protected assets
Owner accounts, device identities, device commands, recovery authorization, encryption
keys, backup contents, audit evidence, tenant boundaries and production control plane.

## Adversaries
Stolen endpoint; stolen password/session; malicious or compromised administrator;
compromised API worker; compromised queue worker; database read/write compromise;
cloud credential theft; replaying or forging commands; malicious dependency or build.

## Required invariants
1. Authentication is not authorization. Every sensitive action is independently evaluated.
2. A device registration is not managed enrollment.
3. No single administrator can approve and execute a destructive operation.
4. No API service can read signing private keys.
5. No queue worker can mint or broaden a command.
6. Commands are short-lived, uniquely identified, audience-bound and device-bound.
7. Replay, expired, malformed, unsigned or unverifiable commands are rejected.
8. Audit append failure blocks sensitive state transitions.
9. Loss of Redis, attestation, KMS, R6/R7, backup verification or policy service fails closed.
10. A cloud compromise must not expose plaintext backup keys by default.

## Trust boundaries
- User/browser to public API
- API to policy service
- API/worker to command signing service
- Worker to platform push/MDM provider
- Device to receipt verification
- Application database to independent audit archive
- Production control plane to backup/security plane

## Residual risks
No software can guarantee control of powered-off, disconnected, factory-reset, bootloader-
unlocked, hardware-damaged or agent-removed devices. Prevent-wipe controls are platform-
specific and cannot promise prevention of every reset path.
