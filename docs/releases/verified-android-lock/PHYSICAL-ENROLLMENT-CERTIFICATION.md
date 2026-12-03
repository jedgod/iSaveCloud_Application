# R6 physical-device enrollment certification

Status: **not run.** No physical-device enrollment, real Google attestation or signed request to a running server has happened. This is the runbook and the evidence tooling; the native lock is a separate test afterwards.

## Preconditions (owner-confirmed, not assumed)
- Physical access to the device and its owner's consent. The test does not reset, lock or wipe it.
- A non-production server with Google's attestation roots in the **server process**, migration `20261208_r6_agent_applications.sql` applied to a disposable database, and a dedicated test user and device record.
- `com.isavecloud.agent` registered (operator action) with the SHA-256 of the signing certificate of the APK being tested. A debug-signed APK is acceptable only as an explicitly registered test identity.
- A fresh owner-issued code (owner signs in, recent authentication, `POST /device-agent/enrollment/authorize`). The code is passed in the environment, never typed into chat or committed.

## Sequence
Always set `ANDROID_SERIAL` explicitly; add `-PallowPhysicalDevice=true` only for the intended phone.

1. **Identity (read-only).** `node apps/device-agent/certification/certify-r6-enrollment.cjs preflight --serial <serial> --apk <apk> --i-confirm-device-consent --i-confirm-test-server` with `CERT_DB_URL` set. Checks the attached device, the installed package, that the installed APK's signing certificate equals the APK you built, and that the registry holds exactly that package and those digests.
2. **Install and enroll** in the app: device ID, the code, the test server address. The app sends the real hardware-backed attestation chain with no `Authorization` header. A device without secure hardware must refuse and send nothing.
3. **Verify the server side.** `verify-enrollment --device-id <id>` (optionally `AGENT_AUTH_CODE` to compare the consumed authorization by hash): active key, approved application, key bound to the device owner, authorization issued to that owner and consumed, audit entries, and verified signed requests.
4. **Signed HTTP.** Press "Check signed connection" in the app: one signed `commands/pull` with no account token. Expect "The server accepted the signed request". Run step 3 again to see the verified-request count.
5. **Revocation.** On the test server revoke the application (`agent-applications.cjs revoke`). Run `verify-revocation --device-id <id>`, then press the button again: it must be refused. A request already past authorization when the revocation committed can still finish; that window is recorded, not hidden.
6. **Evidence.** The harness writes `apps/device-agent/certification/evidence/*.json` (git-ignored) with codes, bearer tokens and PEM blocks removed. Keep sanitized server logs with it. Do not attach codes or key material.

## What this does not prove
Native locking on a Device Owner phone. Until that separate test succeeds and the server records verified evidence, locking is not validated.
