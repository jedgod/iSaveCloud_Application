# iSaveCloud R6 completion integration kit
This is **not** a production-complete R6 implementation. It is a fail-closed, source-level integration kit covering the requested iOS client skeleton, networked Play Integrity decode, challenge/key enrollment, request signatures, rate-limit adapter, and additive SQL. It deliberately refuses platform enrollment without independently validated key attestation/App Attest verifiers.

## Test
`npm test` (no external dependencies). Run `node --test tests/r6.unit.test.mjs`.

## How to integrate
1. Work in a separate branch. Compare `20261124_r6_security_additions.sql` with the existing `20261123_r6_device_attestation.sql`; consolidate conflicts, never blindly apply both.
2. Adapt the existing Express auth `req.user` and ownership functions. Mount body raw-buffer capture (`express.json({verify:(req,res,buf)=>{req.rawBody=Buffer.from(buf)}})`) only where appropriate; enforce body limits.
3. Use audited Apple App Attest and Android hardware key-attestation verifier adapters. Google Play Integrity token decoding is implemented but **does not prove hardware-bound ownership of the separately generated signing key**.
4. Provide an OAuth2 access token via approved Google service-account identity; never hardcode a service-account key.
5. Provide a shared Redis rate limiter. Never use in-memory counters for multi-replica protection.
6. Define signed routes by exact external paths and canonicalization; dynamic paths need explicit canonical binding. Reject ambiguous proxy rewrites.
7. Connect every agent route; never allow user bearer token alone for agent operations.
8. Test on real Android and iOS devices and perform independent security review.

## Trust anchors
Use Google's authenticated Play Integrity API and separately verified Android key-attestation trust chain, root certificate and revocation data. Use Apple's App Attest chain anchored to an authenticated pinned Apple root in the audited verifier. Keep release certificate digest in protected configuration. Never download arbitrary root URLs at runtime or treat untrusted client roots as trust anchors.

## Status
NO-GO. No production DB accessed or migrations applied. No actual Android/iOS app built. No Apple or Android hardware key-attestation verifier implemented. No live network verification performed.
