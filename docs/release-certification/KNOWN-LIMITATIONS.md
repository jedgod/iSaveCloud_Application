# Known limitations (as of f4a2be8)

- Paired registration scans report the scanning phone's position, not the registered device's. They are labelled as such and stored UNATTESTED.
- 38 harness-named scratch databases of unverified provenance remain on the local PostgreSQL server (read-only inventory: scripts/scratch-db-inventory.cjs). None were deleted.
- The baseline run recorded no per-suite duration or exit code, and ran with Codex's uncommitted files in the tree.
- An earlier full run saw a load-induced timeout in password-recovery (12/12 alone); the 03ec198 run had none.
- R8.5: UI, notifications, session / sharing-grant / location-stream revocation, the legal-hold admin screen, and ownership-proof PNG cache cleanup on logout are not implemented. Transfer is unverified on physical devices.
- An unverified recipient account gets an explicit EMAIL_NOT_VERIFIED on accept rather than a generic not-found.
- R8.6: react-native-nfc-manager is not added; the Android native build and NFC tag tests are outstanding; iOS NFC is not addressed.
- This workspace's mobile node_modules predate the R8.2 layout (needs NODE_PATH); a clean `npm ci` has not been run this session.
