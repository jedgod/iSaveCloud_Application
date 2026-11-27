# PATPS engines: SIL, REP and DFE in iSaveCloud

Branch: `feature/patps-sil-rep-dfe`. Production remains NO-GO. Destructive device operations (Remote Wipe, Prevent Wipe, automated containment) stay disabled.

## The three engines (kept separate)
| Engine | Job | Package |
|---|---|---|
| **SIL** Security Isolation Layer | authorizes and protects sensitive operations: policy, signed short-lived commands, replay protection, hash-chained audit | `isavecloud-security-isolation-layer` |
| **REP** Real-Time Endpoint Protection | detects: signed endpoint events, ransomware-like behaviour, tampering, one incident per type | `isavecloud-patps-realtime-encryption` (src/rep) |
| **DFE** Device and File Encryption | protects stored data: AES-256-GCM files, wrapped keys, native disk-encryption posture, recovery readiness | same package (src/dfe) |

The packages are unchanged TypeScript in `apps/api/engines/src/{sil,rep,dfe,shared}`, compiled with strict `tsc` to `engines/dist` (`npm run build:engines`, run automatically by `predev` and `prestart`). Their tests run unchanged under Jest through `test/helpers/vitest-shim.js`, with two fixes to bugs in the packages' own tests (see "Defects found").

Adapters (the packages' "ports") are in `apps/api/src/patps-engines/`, in JavaScript, bound to the real systems. Tenancy: each account is its own tenant (`tenantId` = user id).

## How SIL protects the other two
- Every REP and DFE audit event is written to the SIL per-tenant hash chain **and** the R7 chain, in the same database transaction as the action. If either fails, the action is undone.
- DFE key rotation is a SIL decision (`KEY_ROTATION`: fresh MFA step-up, request id, reason) and is audited before and after.
- SIL command signing asks R6/R7 first for **every** action (the SIL policy alone only checks destructive ones), so SIL can never authorize something R7 would refuse.
- REP and DFE never decide who may act; they use the verified session (owner) and the R6-signed device (agent).

## R6/R7 stays authoritative
- Device identity: R6 hardware key. Trust and freshness: R7 trust record. Commands for Lock, Locate, Lost Mode and Backup are unchanged (`POST /devices/:id/commands`).
- "managed" comes only from a VERIFIED PATPS management enrollment (nothing can create one yet); "attested" only from a fresh R7 trust record; "revoked" from a revoked R7 trust record.
- REP does **not** feed R7 risk scores: device-reported telemetry is untrusted, and letting it raise risk would let a compromised agent lock an owner out. R7's own rule (devices may only report a few signals) is preserved.

## Routes
- SIL: `POST /sil/commands`, `GET /sil/audit/verify`.
- DFE: `POST /dfe/files/:id/encrypt`, `GET /dfe/files/:id`, `POST /dfe/files/:id/decrypt` (step-up), `POST /dfe/files/:id/verify`, `POST /dfe/keys/rotate`, `GET /dfe/status`, `GET /dfe/devices/:id/encryption-status`.
- REP (owner): `GET /rep/devices/:id/status`, `GET /rep/devices/:id/incidents`, `POST /rep/incidents/:id/status`.
- REP (device, R6-signed): `POST /r7/agent/rep/events`, `POST /r7/agent/rep/disk-posture`.

REP and DFE use the packages' services and rules inside one transaction per request. The packages' own REP/DFE routers answer before any commit, so they are compiled but not mounted. The SIL router is mounted as shipped.

## Configuration
| Variable | Meaning |
|---|---|
| `DFE_KMS_KEY_ID`, `DFE_KMS_REGION` | AWS KMS key that wraps data keys (production). Needs `@aws-sdk/client-kms`. Never run against real AWS here. |
| `DFE_MASTER_KEY_B64` (+ `DFE_MASTER_KEY_PREVIOUS_B64`) | local 32-byte key. **Development and test only**; refused when `NODE_ENV=production`. |
| `SIL_KMS_KEY_ID`, `SIL_KMS_REGION`, `SIL_SIGNING_KID` | KMS key that signs SIL commands. With none set, no command can be signed or queued. |
| `PATPS_REMOTE_WIPE_ENABLED` | must stay unset. |

With none of the key variables set, encryption and signing refuse (fail closed).

## Defects found in the packages (reported, not hidden)
1. `policy.test.ts` shared one actor and one device across all tests, so a test that changed them (personal device, stale attestation, revoked) broke every later test. Fixed by copying per test.
2. `file-crypto.test.ts` fake `unwrapDataKey` took the key id where the wrapped key belongs. Fixed.
3. The packages' REP/DFE routers send their response before any commit (see above), and the DFE 8 MiB limit is moot: the API's JSON body limit (10 MB) allows about 7.5 MiB of plaintext.
4. The SIL policy does not require attestation for non-destructive actions (fixed at the signing step).
5. The SIL receipt shape is undefined in the package; this integration defines it: `{commandId, payloadHash, outcome, executedAt, signature}`, signed (ECDSA P-256, device hardware key) over `{commandId, deviceId, payloadHash, outcome, executedAt}`.

## Native agents (read-only examples, not an EDR)
`apps/api/engines/agents/{windows,macos,linux}` report disk-encryption posture (BitLocker, FileVault, LUKS). They are examples. There is no signed native agent that sends REP events or posture to these routes yet.
