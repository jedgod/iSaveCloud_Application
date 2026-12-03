package com.isavecloud.agent.r6

import java.security.SecureRandom
import java.time.Clock

/**
 * Builds and signs R6 requests. It refuses, before anything is signed, what the server would refuse anyway: a timestamp outside the
 * server's window, an empty or oversized nonce, and a target the server cannot bind to a signature.
 */
class R6RequestSigner(
    private val keyId: String,
    private val deviceId: String,
    private val key: SigningKey,
    private val clock: Clock = Clock.systemUTC(),
    private val random: SecureRandom = SecureRandom(),
) : DeviceRequestSigner {
    init {
        require(keyId.isNotEmpty()) { "The device has no enrolled R6 key" }
        require(deviceId.isNotEmpty() && deviceId.length <= 128) { "Invalid device id" }
    }

    override fun keyId(): String = keyId

    override fun deviceId(): String = deviceId

    override fun sign(method: String, target: String, timestamp: String, nonce: String, body: ByteArray): SignedRequest {
        require(method.isNotEmpty()) { "Missing method" }
        requireBindableTarget(target)
        require(nonce.isNotEmpty() && nonce.length <= MAX_NONCE) { "The nonce must be 1 to $MAX_NONCE characters" }
        val epoch = timestamp.toLongOrNull()
        require(epoch != null) { "The timestamp must be epoch milliseconds" }
        val skew = Math.abs(clock.millis() - epoch)
        require(skew <= SIGNATURE_SKEW_MS) { "The timestamp is outside the ${SIGNATURE_SKEW_MS / 1000}s window the server accepts" }
        val message = R6Canonical.message(method, target, deviceId, timestamp, nonce, body)
        return SignedRequest(keyId, deviceId, timestamp, nonce, key.sign(message.toByteArray(Charsets.UTF_8)))
    }

    override fun signNow(method: String, target: String, body: ByteArray): SignedRequest {
        val nonce = ByteArray(NONCE_BYTES).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
        return sign(method, target, clock.millis().toString(), nonce, body)
    }

    companion object {
        const val SIGNATURE_SKEW_MS = 60_000L // server: SIGNATURE_SKEW_MS
        const val MAX_NONCE = 128             // server: nonce.length > 128 is refused
        const val NONCE_BYTES = 12            // the existing R6 client sends 12 random bytes as hex

        /** Mirrors apps/api/src/r6/path.cjs: ambiguous targets are refused by the server, so they are never signed. */
        fun requireBindableTarget(target: String) {
            val q = target.indexOf('?')
            val path = if (q == -1) target else target.substring(0, q)
            require(path.startsWith("/")) { "The target must start with /" }
            require(!Regex("[\\u0000-\\u001f\\u007f\\\\#]").containsMatchIn(target)) { "The target has control characters, a backslash or a fragment" }
            require(!path.contains("//")) { "The target path has an empty segment" }
            require(!Regex("(^|/)\\.\\.?(/|$)").containsMatchIn(path)) { "The target path has a dot segment" }
            require(!Regex("%2e|%2f|%5c|%00", RegexOption.IGNORE_CASE).containsMatchIn(path)) { "The target path has an encoded dot, slash or NUL" }
        }
    }
}
