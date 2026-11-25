# Known limitations (as of f4a2be8)

- Paired registration scans report the scanning phone's position, not the registered device's. They are labelled as such and stored UNATTESTED.
- 38 harness-named scratch databases of unverified provenance remain on the local PostgreSQL server (read-only inventory: scripts/scratch-db-inventory.cjs). None were deleted.
- The baseline run recorded no per-suite duration or exit code, and ran with Codex's uncommitted files in the tree.
- An earlier full run saw a load-induced timeout in password-recovery (12/12 alone); the 03ec198 run had none.
- R8.5: web and mobile screens exist (typecheck clean) but have not been exercised in a real browser or on a physical phone; no automated UI tests were written for them. The legal-hold admin screen and ownership-proof PNG cache cleanup on logout are not implemented. Transfer is unverified on physical devices.
- R8.5 mobile: after accepting, the receiving phone offers 'Enroll this device now' only when its stored device id equals the transferred device; accepting on a different phone shows instructions only. Enrollment uses rotate, since the previous owner's key is still in the keystore.
- An unverified recipient account gets an explicit EMAIL_NOT_VERIFIED on accept rather than a generic not-found.
- R8.6: react-native-nfc-manager is not added; the Android native build and NFC tag tests are outstanding; iOS NFC is not addressed.
- This workspace's mobile node_modules predate the R8.2 layout (needs NODE_PATH); a clean `npm ci` has not been run this session.
- Observed 2026-11-25 after f4a2be8: v82 'attested owner receives a PDF' failed once in a combined 3-suite run under CPU load and passed 52/52 on an immediate isolated re-run. Treated as load flakiness; the final regression must run on a quiet machine.
- R8.5 revocation scope as found in the code: sharing (secure_shares) and event/location streams are not device-scoped, so there is no device sharing grant to revoke; access is gated on devices.userId and on the user id stored with each location row. This is proven by tests, not by a revocation step. There are no device-bound auth sessions (auth_sessions has no device column); device credentials are the R6 keys, which are revoked.
- R8.5 notifications: durable in-app records plus an SSE device.transfer event; no e-mail or mobile push is sent for transfers yet (not wired to an existing transactional sender).
