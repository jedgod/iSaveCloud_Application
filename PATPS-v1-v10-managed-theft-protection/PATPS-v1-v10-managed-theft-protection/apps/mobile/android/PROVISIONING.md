# Android Device Owner provisioning

A normal installed app or ordinary Device Admin receiver cannot become Device Owner
through an in-app toggle. Provision during initial device setup or an approved Android
Enterprise fully-managed provisioning flow. Implement a DPC receiver, enrollment token
exchange, hardware-backed Android Key Attestation, Keystore signing key, signed command
verification, nonce replay protection, expiry checks and signed policy receipts.
The Kotlin policy helper is not a complete DPC or provisioning implementation.
Test clean provisioning on supported Android versions and OEM devices.
