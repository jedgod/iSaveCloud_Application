# ARPE architecture

Releases: ARPE 1 enrollment/ownership; ARPE 2 Android Device Owner restrictions; ARPE 3 Apple supervised MDM; ARPE 4 tamper/health/reset signals; ARPE 5 reset recovery/re-enrollment/testing/certification.

Trust flow: UNENROLLED -> CHALLENGE_PENDING -> OWNERSHIP_VERIFIED -> ENROLLMENT_PENDING -> MANAGED_ACTIVE. Suspicious reset/tamper -> QUARANTINED -> RECOVERY_PENDING -> OWNER_VERIFIED -> REENROLLMENT_PENDING -> MANAGED_ACTIVE after a fresh platform acknowledgement.

Invariants:
- Personal registration never grants managed controls.
- Reset never deletes cloud theft reports, backups, ownership history or audit records.
- Reset/tamper suspicion quarantines device and revokes old credentials.
- Re-trust requires independent owner proof, fresh enrollment, fresh attestation and R6/R7 authorization where applicable.
- Unknown platform capability means unsupported, never protected.
- Queued policy is not applied policy; require verified platform receipt.
