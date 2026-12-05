package com.isavecloud.agent.enroll

import com.isavecloud.agent.r6.AttestingKeyGenerator
import com.isavecloud.agent.r6.HttpTransport
import com.isavecloud.agent.r6.R6Enrollment
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.time.Clock

/** Non-secret record of a completed enrollment. The private key stays in the Android Keystore; the authorization code and any account token are never stored. */
data class EnrolledState(
    val deviceId: String,
    val keyId: String,
    val keyAlias: String,
    val enrolledAtEpochMs: Long,
    val securityLevel: String,
    val strongBoxBacked: Boolean,
    val baseUrl: String,
)

interface EnrollmentStore {
    fun load(): EnrolledState?
    fun save(state: EnrolledState)
    fun clear()
}

enum class Failure { INVALID_INPUT, HARDWARE_KEY_REQUIRED, NETWORK, CODE_REJECTED, APPLICATION_NOT_APPROVED, ATTESTATION_REJECTED, DEVICE_REJECTED, KEY_CONFLICT, RATE_LIMITED, SERVER_ERROR, BAD_RESPONSE }

/** Whether the authorization code can still be used after this outcome. */
enum class CodeState { UNUSED, CONSUMED_OR_UNKNOWN }

sealed class EnrollmentResult {
    data class Enrolled(val state: EnrolledState) : EnrollmentResult()
    data class Failed(val failure: Failure, val message: String, val code: CodeState) : EnrollmentResult()
}

/** Local checks only; the server is the authority on whether a code is valid. */
object EnrollmentInput {
    // The server issues 32 random bytes as base64url without padding: always 43 characters.
    private val CODE = Regex("^[A-Za-z0-9_-]{43}$")
    private val DEVICE = Regex("^[A-Za-z0-9._:-]{1,128}$")
    private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")

    fun code(raw: String): String? = raw.trim().takeIf { CODE.matches(it) }
    fun deviceId(raw: String): String? = raw.trim().takeIf { DEVICE.matches(it) }

    /** HTTPS only. Cleartext is allowed solely for a local development server and only when [allowCleartext] (debuggable builds). */
    fun baseUrl(raw: String, allowCleartext: Boolean): String? {
        val uri = try { URI(raw.trim()) } catch (e: Exception) { return null }
        val host = uri.host ?: return null
        if (uri.userInfo != null || uri.query != null || uri.fragment != null || !(uri.path.isNullOrEmpty() || uri.path == "/")) return null
        val ok = uri.scheme == "https" || (allowCleartext && uri.scheme == "http" && (host in LOCAL_HOSTS || host.startsWith("192.168.") || host.startsWith("10.")))
        return if (ok) "${uri.scheme}://${uri.authority}" else null
    }
}

/**
 * Enrolls this agent with the server using an owner-issued authorization code. The agent holds no owner credential: it creates a
 * non-exportable Keystore key whose attestation names the code as challenge, sends the public key and the real attestation chain, and
 * marks itself enrolled only when the server confirms with a key id. No synthetic evidence, no Authorization header.
 */
class EnrollmentClient(
    private val keys: AttestingKeyGenerator,
    private val transport: HttpTransport,
    private val store: EnrollmentStore,
    private val aliasFor: (String) -> String,
    private val clock: Clock = Clock.systemUTC(),
    private val suffix: () -> String = { java.lang.Long.toString(java.security.SecureRandom().nextLong() ushr 1, 36) },
    /** TEST ONLY: true only in a debug build made with -PemulatorTestAttestation=true AND running on an emulator (see EnrollmentActivity). */
    private val allowSoftwareKeyForEmulatorTest: Boolean = false,
) {
    fun enroll(deviceIdRaw: String, codeRaw: String, baseUrlRaw: String, allowCleartext: Boolean): EnrollmentResult {
        val code = EnrollmentInput.code(codeRaw)
            ?: return invalid("The code must be exactly 43 letters, digits, '-' or '_', as shown by your iSaveCloud account. Check for missing or extra characters.")
        val deviceId = EnrollmentInput.deviceId(deviceIdRaw)
            ?: return invalid("Enter the device ID shown with the code (letters, digits, '.', '_', ':' or '-').")
        val baseUrl = EnrollmentInput.baseUrl(baseUrlRaw, allowCleartext)
            ?: return invalid(if (allowCleartext) "Enter the server address as https://host (http is allowed only for a local development server)." else "Enter the server address as https://host.")

        val previous = store.load()
        val alias = aliasFor(deviceId) + "_" + suffix() // unique per attempt: a failed attempt can never delete the key of an earlier enrollment
        val key = try { keys.generate(alias, code) } catch (e: Exception) {
            runCatching { keys.delete(alias) }
            return Failure.HARDWARE_KEY_REQUIRED.fail("This device could not create an attested key (${e.javaClass.simpleName}). Nothing was sent; the code is still unused.", CodeState.UNUSED)
        }
        if (!key.protection.insideSecureHardware && !allowSoftwareKeyForEmulatorTest) {
            keys.delete(alias)
            return Failure.HARDWARE_KEY_REQUIRED.fail("This device cannot keep the key in secure hardware (level: ${key.protection.securityLevel}). It cannot be enrolled. Nothing was sent; the code is still unused.", CodeState.UNUSED)
        }

        val body = R6Enrollment.agentBody(deviceId, code, key).toByteArray(Charsets.UTF_8)
        val headers = mapOf("Content-Type" to "application/json") // deliberately no Authorization header
        val (status, text) = try {
            transport.post("$baseUrl/api/v1/device-agent/enrollment/enroll", headers, body)
        } catch (e: IOException) {
            keys.delete(alias)
            return Failure.NETWORK.fail("The server could not be reached. This device is NOT enrolled. If the connection dropped after sending, the code may already be used: ask the owner for a new code (and to revoke any key shown for this device).", CodeState.CONSUMED_OR_UNKNOWN)
        }
        val json = runCatching { JSONObject(text.ifEmpty { "{}" }) }.getOrDefault(JSONObject())

        if (status == 201) {
            val keyId = json.optString("keyId")
            val result = json.optString("status")
            if (!UUID.matches(keyId) || (result != "enrolled" && result != "rotated")) {
                keys.delete(alias)
                return Failure.BAD_RESPONSE.fail("The server's answer was not a valid enrollment confirmation, so this device is NOT enrolled. Ask the owner for a new code.", CodeState.CONSUMED_OR_UNKNOWN)
            }
            val state = EnrolledState(deviceId, keyId, alias, clock.millis(), key.protection.securityLevel, key.protection.strongBoxBacked, baseUrl)
            store.save(state)
            if (previous != null && previous.keyAlias != alias) runCatching { keys.delete(previous.keyAlias) } // the server revoked the old key when it rotated
            return EnrollmentResult.Enrolled(state)
        }
        keys.delete(alias) // a refused enrollment never leaves a key behind; any earlier enrolled key is untouched
        return refusal(status, json.optString("code"))
    }

    private fun refusal(status: Int, code: String): EnrollmentResult.Failed {
        val again = "A failed attempt may use up the code: ask the owner to issue a new one."
        return when {
            status == 429 -> Failure.RATE_LIMITED.fail("Too many attempts. Wait a minute and try again with the same code.", CodeState.UNUSED)
            code == "CHALLENGE_INVALID" -> Failure.CODE_REJECTED.fail("The code is invalid, expired (10 minutes) or already used, or it was issued for a different device. Ask the owner for a new code.", CodeState.CONSUMED_OR_UNKNOWN)
            code == "AGENT_APPLICATION_NOT_APPROVED" -> Failure.APPLICATION_NOT_APPROVED.fail("This app is not approved for enrollment, or its approval was withdrawn. $again", CodeState.CONSUMED_OR_UNKNOWN)
            code.startsWith("ATTESTATION_") -> Failure.ATTESTATION_REJECTED.fail("The server did not accept this device's hardware attestation ($code). $again", CodeState.CONSUMED_OR_UNKNOWN)
            code == "KEY_ALREADY_ENROLLED" -> Failure.KEY_CONFLICT.fail("This device already has a key from another application. The owner must revoke it first, then issue a new code.", CodeState.CONSUMED_OR_UNKNOWN)
            code == "DEVICE_NOT_FOUND" || status == 404 -> Failure.DEVICE_REJECTED.fail("The server does not know this device ID for the owner who issued the code. $again", CodeState.CONSUMED_OR_UNKNOWN)
            status >= 500 -> Failure.SERVER_ERROR.fail("The server had a problem ($status). This device is NOT enrolled. $again", CodeState.CONSUMED_OR_UNKNOWN)
            else -> Failure.SERVER_ERROR.fail("The server refused the enrollment ($status${if (code.isNotEmpty()) " $code" else ""}). $again", CodeState.CONSUMED_OR_UNKNOWN)
        }
    }

    private fun invalid(message: String) = EnrollmentResult.Failed(Failure.INVALID_INPUT, message, CodeState.UNUSED)
    private fun Failure.fail(message: String, code: CodeState) = EnrollmentResult.Failed(this, message, code)

    private companion object {
        val UUID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    }
}
