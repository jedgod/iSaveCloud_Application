package com.isavecloud.agent.r6

import java.util.Base64

/** The headers that sign one request. The field names are the R6 wire names (apps/api/src/r6/router.cjs verifySignedUnthrottled). */
data class SignedRequest(
    val keyId: String,
    val deviceId: String,
    val timestamp: String,
    val nonce: String,
    /** DER-encoded ECDSA (SHA-256, P-256) signature over the canonical message. */
    val signature: ByteArray,
) {
    fun signatureHeaderValue(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(signature)

    fun headers(): Map<String, String> = mapOf(
        "x-r6-key-id" to keyId,
        "x-r6-device-id" to deviceId,
        "x-r6-nonce" to nonce,
        "x-r6-timestamp" to timestamp,
        "x-r6-signature" to signatureHeaderValue(),
    )
}

/**
 * Signs requests the way the R6 server verifies them. The dispatcher depends on this interface only; whether the key lives in the
 * Android Keystore or (in unit tests) in software is the implementation's business.
 */
interface DeviceRequestSigner {
    /** The server-issued key id (r6_device_keys.id) this device was enrolled with. */
    fun keyId(): String

    fun deviceId(): String

    /** Signs exactly [body] for exactly [method] and [target] (path + query as the server will receive it). */
    fun sign(method: String, target: String, timestamp: String, nonce: String, body: ByteArray): SignedRequest

    /** Signs with a fresh timestamp and a fresh single-use nonce. */
    fun signNow(method: String, target: String, body: ByteArray): SignedRequest
}

/** Something that produces a DER ECDSA(SHA-256) signature without ever handing out the key. */
interface SigningKey {
    fun sign(message: ByteArray): ByteArray
}
