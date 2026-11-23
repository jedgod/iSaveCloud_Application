# Zero-trust gateway (R7)

Status: **integrated into the API and the Android agent, tested on a disposable database with synthetic attestation evidence.
Not validated on real devices. Production remains NO-GO.** Built on R6 (`docs/device-attestation-r6.md`); read that first.

Adapted from the `isavecloud-r7` source pack: converted to CommonJS, mapped onto the live TEXT identifiers, and wired to the real
R6 middleware, auth sessions and ownership-dispute table instead of the pack's placeholder adapters.

## What it adds
| Area | Behaviour |
|---|---|
| Device trust | `r7.device_trust` is written **only** by R6 key events (enroll / rotate / revoke) inside R6's transaction. No public route can mark a device verified. A verified signed request keeps `last_verified_at` fresh (throttled to 30 s). |
| Command gateway | `POST /api/v1/r7/devices/:id/commands` (owner). Actions: `REQUEST_LOCATION`, `ENABLE_LOST_MODE`, `STOP_LOST_MODE`, `LOCK_DEVICE`. Idempotency-Key required; same key + different request = 409; at most 10 commands waiting per device; payload fields whitelisted. Every refusal is written to the audit chain. |
| Policy (`policy.cjs`, pure) | owner only; account not suspended; no open ownership dispute (live `device_ownership_disputes`); device verified with a bound key and fresh trust (24 h since last proof of key possession); **MFA step-up** (≤5 min, password-only refused) for lock / lost mode; no lock / lost-mode against the phone you are using; no sensitive command when risk ≥ 80 (finding the phone stays allowed). |
| Device queue | `POST /r7/agent/commands/pull` and `/ack`, `/r7/agent/risk-events`. **Always** require the R6 signature from the enrolled device (a session alone is refused, whatever `R6_AGENT_SIGNING` says). 45 s leases, expiry after 5 min, receipts (`sha256`) stored with the verifying key id. A phone can only see and acknowledge its own commands. |
| Risk | Deterministic weights. A device may only self-report `simChanged`, `unusualLocation`, `rootReported`; server-only facts (`agentReplay`, `keyRevoked`, `attestationFailed`) are ignored if a device sends them. Self-reports never lower the score faster than 10 points/hour. Server-seen replays (R6 `REPLAY_DETECTED`) add to the score. |
| Incidents / alerts | Reaching 80 opens one `DEVICE_RISK` incident and an alert per device; owners list and resolve them. |
| Evidence | Metadata only: `vault:` object reference, SHA-256, classification, retention. No storage, KMS or WORM — those are not implemented. |
| Audit | Hash-chained `r7.audit_chain`, append-only by trigger (UPDATE / DELETE / TRUNCATE refused). `GET /r7/audit/verify` (admin) recomputes the chain and the head, so a privileged rewrite that bypasses the trigger is still detected. |

## Phone (Android)
`r7CommandAgent.ts` pulls leased commands once the phone has an enrolled key, runs them (lock, Lost Mode on/off, location fix
queued through the offline queue) and posts a receipt: `sha256` of `{commandId, action, outcome, resultCode, executedAt}`. A
scan that finds root also reports `rootReported`. **A receipt records what the app did; it is not proof the operating system
carried the action out.** Lock needs device-admin, Lost Mode needs Device Owner enrollment; otherwise the command is reported `failed`
with a reason code.

## Database
`apps/api/db/migrations/20261124_r7_zero_trust.sql` (schema `r7`; requires the R6 migration). Additive. **Not applied anywhere;
production needs a reviewed schema fingerprint, a rehearsal and explicit approval.** Until it is applied, the R6 hooks are no-ops.

## Configuration
`R7_RATE_LIMIT_MAX` (requests/minute/IP, default 120; in-memory, per process).

## Not done / caveats
- The same-device rule uses the client-supplied `x-current-device-id` hint (as the existing rule does): a safety rule, not an authentication boundary.
- Rate limiting is in-process, not distributed (no Redis). Behaviour on database or Redis outage is untested.
- The web app has no UI for R7 (trust, incidents, alerts, command history are API-only). No staff console; no staff dispute review.
- Evidence storage, KMS signing/anchoring of the audit head, retention enforcement, legal holds, notifications and privacy/consent flows are not implemented.
- The two command systems coexist: the older `device_commands` pipeline (Protection Center scan, Recovery Lost Mode) is unchanged; R7 is the signed, policy-gated path for the four actions above. Moving the web actions onto R7 is future work.
- Risk weights and thresholds are unvalidated starting values.
- Nothing here has run on a physical phone; all attestation evidence in tests is synthetic.

## Completion additions (staff disputes, signed checkpoints)
**Ownership-dispute review (API only).** `GET /staff/ownership-disputes[?status=]`, `GET /staff/ownership-disputes/:id`,
`POST /staff/ownership-disputes/:id/start-review` (OPEN -> REVIEW) and `/resolve {outcome: RESOLVED|REJECTED, resolution}` (REVIEW -> terminal,
written reason of 3 to 1000 characters). Staff or admin role only; accounts are masked; a staff member who is the claimant or the owner of the
disputed device is refused (`CONFLICT_OF_INTEREST`). Every transition writes `device_audit_logs` and, when the R7 schema exists, the hash-chained
audit. While a dispute is OPEN or in REVIEW the gateway refuses remote commands on the device (`OWNERSHIP_DISPUTED`); resolving lifts that.
Recording an outcome does **not** move a device between accounts: that remains a separate manual process. The staff page is `/staff/device-disputes`.

**Signed audit checkpoints.** `POST /r7/audit/checkpoint` (admin) verifies the whole hash chain and signs `(entry count, head hash)` with the key
in `R7_CHECKPOINT_PRIVATE_KEY_PEM`/`_FILE` (Ed25519 or ECDSA); a chain that does not verify is never signed. `GET /r7/audit/checkpoints/verify`
re-checks every signature and that the entry at each signed position still carries the signed head, so a **consistent** rewrite of history
(which the hash chain alone cannot see) is detected. `GET /r7/audit/checkpoints/export` returns the public key and the signed checkpoints for
storage the API cannot rewrite. The checkpoint table is append-only by trigger (`20261125_r7_audit_checkpoints.sql`, additive, not applied anywhere).
**Key options:** an AWS KMS ECC P-256 key (`R7_CHECKPOINT_KMS_KEY_ID` + `R7_CHECKPOINT_KMS_REGION`; install `@aws-sdk/client-kms` first; the private key never leaves KMS), or a software key. KMS is preferred when both are set. `R7_CHECKPOINT_INTERVAL_MINUTES` (e.g. 15) starts a timer that logs failures instead of throwing. KMS was tested with a fake client only, never real AWS.
**Limit with a software key:** someone with both database write access and that key could forge checkpoints. Keep keys off the database host and ship exports off-box; there is no missed-checkpoint alerting.
