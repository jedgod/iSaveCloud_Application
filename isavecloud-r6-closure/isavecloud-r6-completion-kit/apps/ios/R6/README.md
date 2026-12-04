# iOS integration
1. Create a native iOS target and configure the App Attest entitlement and production team/bundle identifiers.
2. Call authenticated enrollment challenge API; base64url-decode the nonce bytes.
3. Generate and securely persist the App Attest key identifier (Keychain).
4. Call `attest` and submit CBOR attestation + keyId to the server; do not send a self-asserted public key.
5. Server must verify Apple chain, appID hash, nonce, key binding and store extracted public key/counter.
6. For subsequent requests generate assertions and verify increasing counters transactionally.
7. Test on real iPhones, including unsupported-device policy and reinstall/key recovery.
This Swift file does not implement a complete iOS application or server verifier.
