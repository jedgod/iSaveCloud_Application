# ARPE v1–v5 release gates

ARPE 1: real owner proof, step-up, challenge binding/expiry, signed fresh enrollment proof.
ARPE 2: physical Android Device Owner provisioning, apply/read-back policy on each supported OEM/OS.
ARPE 3: Apple supervised MDM/APNs, validated restrictions, authenticated command response.
ARPE 4: signed signal ingestion, replay/freshness checks, heartbeat monitoring, quarantine and credential revocation.
ARPE 5: owner recovery, R6/R7, fresh enrollment/attestation, trust generation rotation, backup restoration, physical reset tests and independent review.

Do not mark gates complete from code inspection alone. Record model, OS build, enrollment mode,
reset path, expected/actual result and reviewer. Keep production activation disabled until approval.
