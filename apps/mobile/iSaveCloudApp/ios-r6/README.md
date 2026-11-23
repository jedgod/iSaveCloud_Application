# iOS App Attest module (R6)

**Status: source only. Never compiled, never run on an iPhone.** The repository has no `ios/` project, and this machine cannot run Xcode.

## Add it to the app
1. Generate the native project (`npx expo prebuild --platform ios`) or open your existing one in Xcode.
2. Add `IsaveDeviceAttest.swift` and `IsaveDeviceAttest.m` to the app target (create the bridging header if Xcode asks).
3. Enable the **App Attest** capability, so the entitlement `com.apple.developer.devicecheck.appattest-environment` is `production`
   for release builds (`development` only for debug builds — the server rejects development attestations in production).
4. Set the server's `R6_IOS_APP_ID` to `TEAMID.your.bundle.id` and supply Apple's App Attestation Root CA (`R6_APPLE_ROOT_PEM`/`_FILE`).

## How it fits
- Enrollment (`src/services/deviceEnrollment.ts`): challenge -> `generateKey` -> `attestKey(keyId, challenge)` -> the server verifies the
  chain, nonce, app id, key and credential id, and **takes the public key from the attestation certificate** (the app sends no key).
- Every device-agent call (`src/security/deviceKey.ts`): `generateAssertion(keyId, canonicalRequest)`; the server verifies the signature and
  requires Apple's counter to increase.
- Reinstall: App Attest keys do not survive an app reinstall. `generateAssertion` then fails with `INVALID_KEY`; the app forgets its stored
  key id and the next enrollment is a **rotation** (needs the owner's step-up). Simulators do not support App Attest.

## Not verified
Nothing here has run on a physical iPhone: the CBOR attestation, the assertion hashing and the counter handling follow Apple's documentation
and are tested on the server with synthetic evidence only.
