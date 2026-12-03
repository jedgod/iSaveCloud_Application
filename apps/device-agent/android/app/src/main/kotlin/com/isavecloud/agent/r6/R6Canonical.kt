package com.isavecloud.agent.r6

import java.security.MessageDigest
import java.util.Locale

/**
 * The exact byte string the R6 server verifies (apps/api/src/r6/crypto.cjs, canonical()):
 *   R6-V2 \n METHOD \n target \n deviceId \n timestamp \n nonce \n sha256hex(raw body)
 * Shared test vectors (apps/device-agent/test-vectors/r6-v2-canonical.json) are generated from the server code and checked here.
 */
object R6Canonical {
    const val VERSION = "R6-V2"

    fun message(method: String, target: String, deviceId: String, timestamp: String, nonce: String, body: ByteArray): String =
        listOf(VERSION, method.uppercase(Locale.ROOT), target, deviceId, timestamp, nonce, sha256Hex(body)).joinToString("\n")

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }
}
