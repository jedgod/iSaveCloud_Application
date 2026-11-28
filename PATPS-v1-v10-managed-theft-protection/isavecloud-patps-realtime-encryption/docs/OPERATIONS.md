# Operations

## Endpoint event lifecycle
1. Agent authenticates using its enrolled device identity.
2. API validates tenant, device status, attestation freshness, event schema, timestamp and replay key.
3. Event is durably stored before acknowledgement.
4. Rules evaluate the event and correlate recent events.
5. Incident is created or updated; alert delivery is asynchronous.
6. Any containment action requires a separate policy decision and authorized platform adapter.

## Encryption lifecycle
1. Generate a random 256-bit per-object DEK.
2. Encrypt content using AES-256-GCM with a unique 96-bit nonce.
3. Bind object ID, tenant ID and format version as authenticated additional data.
4. Wrap the DEK using KMS/HSM; persist only wrapped key and metadata.
5. Store ciphertext and authentication tag.
6. On retrieval, authorize access, unwrap DEK via KMS, authenticate/decrypt, and verify tag.
7. Rotate wrapping keys by rewrapping DEKs; re-encrypt data only when cryptographic policy requires it.

Never log plaintext, DEKs, unwrapped keys, recovery secrets, or full file contents.
