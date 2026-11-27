# Security invariants

- Owner identity comes from authenticated server context.
- Target device belongs to owner and is server-verified.
- High-risk step-up is fresh and purpose-bound.
- Target is enrolled in verified Android Device Owner or Apple supervised MDM.
- Typed confirmation is checked server-side against exact device name.
- Theft/recovery review and backup readiness are mandatory.
- One active wipe per target; idempotency and nonce replay protection are enforced.
- Commands expire; PostgreSQL is authoritative; transport is not state authority.
- R7 audit failure rolls back the state transition.
- Only a signed device receipt with matching nonce and payload digest can complete a wipe.
- Offline, reset, agent-removed or MDM-unreachable devices are not controllable.
- Prevent Wipe is never described as an unconditional guarantee.
