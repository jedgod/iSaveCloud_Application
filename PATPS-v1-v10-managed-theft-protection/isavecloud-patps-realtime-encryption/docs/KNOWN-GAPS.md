# Known gaps — do not represent as completed

1. No signed native EDR agent is included. The API accepts events only through adapter contracts;
   production must implement mutual authentication, event signatures, sequence validation and secure updates.
2. No process/file-system sensor is included. The rule engine only evaluates events supplied by a trusted agent.
3. The Windows/macOS/Linux scripts are read-only posture examples, not complete management agents.
4. No Android/iOS native monitoring agent is included; platform MDM/agent work remains.
5. Full-disk encryption is not performed by this server package. It consumes native posture evidence.
6. File encryption endpoint shown is bounded to 8 MiB base64 input for demonstration/integration;
   production requires streaming multipart/object-storage integration, content length limits and malware scanning.
7. KMS wrapper is an interface. A real cloud KMS/HSM adapter, key policies, audit and rotation are mandatory.
8. Event storage, nonce reservation, incident upsert, rate limiting, outbox and audit ports need real DB implementations.
9. Router body raw bytes must be captured by the host app correctly; never verify a signature over reserialized JSON.
10. iOS/iPadOS and Android posture depends on management mode and OS support.
