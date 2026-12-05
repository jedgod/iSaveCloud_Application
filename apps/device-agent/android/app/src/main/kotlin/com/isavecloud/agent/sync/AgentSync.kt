package com.isavecloud.agent.sync

import com.isavecloud.agent.SignedAgentApi
import com.isavecloud.agent.r6.AgentApiException
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest

/** What the background sync remembers between runs (app-private storage; the real one is [SharedPreferencesAgentSyncMemory]). */
interface AgentSyncMemory {
    /** SHA-256 of "deviceId|token" the server last accepted, and when. Only a hash is kept: the token itself is not needed again. */
    fun registeredToken(): Pair<String, Long>?
    fun rememberToken(hash: String, atMs: Long)
    /** The hardening policy version last applied and reported, and when. */
    fun reportedHardening(): Pair<Int, Long>?
    fun rememberHardening(version: Int, atMs: Long)
    /** SHA-256 of the last management-state report the server accepted (without its timestamp), and when. */
    fun reportedManagement(): Pair<String, Long>? = null
    fun rememberManagement(hash: String, atMs: Long) {}
}

/**
 * One background check-in, run by [AgentSyncWorker] (every ~15 minutes and on demand), by a push wake-up and after a restart. It does what the enrollment
 * screen's buttons do, without anyone opening the app:
 *   1. commands   pull waiting R7 commands over the signed API and handle them (DeviceCommandDispatcher: at most once per command, honest receipts)
 *   2. hardening  pull the owner's policy; apply and report it when its version changed, and re-check once a day so a removed restriction is noticed
 *   3. management report what Android says about this agent's authority (Device Owner, admin active, secure credential), signed; the server queues an
 *                 Android Device Owner lock only after a fresh DEVICE_OWNER report from the current key. Sent when it changed (or the key
 *                 rotated), or every 6 hours.
 *   4. push token tell the server this device's current Firebase token, so new work can wake it (only when it changed, or once a day)
 *
 * The steps are independent: one failing never stops the others. Nothing here trusts a push message: the push only causes this run, and every
 * instruction comes from the signed pull. [Outcome.retry] says whether a later attempt could help (network, rate limit, server error), never for a refusal.
 */
class AgentSync(
    private val api: SignedAgentApi,
    private val deviceId: String,
    private val memory: AgentSyncMemory,
    private val currentToken: () -> String?,
    private val pollCommands: () -> Int,
    /** Applies the policy if its version is not the argument; returns the version it reported, or null when nothing new was reported. */
    private val syncHardening: (lastReported: Int?) -> Int?,
    /** What Android reports about the agent's authority right now (DeviceProtectionController.managementReport), or null when it cannot be read. */
    private val managementReport: () -> JSONObject? = { null },
    /** The R6 key that signs these requests. Part of the management report's change check: the server binds the report to the key that signed it,
     *  so after a key rotation the report must be sent again under the new key even though Android's answers did not change. */
    private val keyId: String = "",
    private val now: () -> Long = System::currentTimeMillis,
) {
    data class Outcome(val commandsHandled: Int?, val hardeningReported: Int?, val tokenRegistered: Boolean, val failures: List<String>, val retry: Boolean,
                       val managementReported: Boolean = false) {
        val ok get() = failures.isEmpty()
    }

    fun runOnce(): Outcome {
        val failures = mutableListOf<String>()
        var retry = false
        fun <T> step(name: String, block: () -> T): T? = try {
            block()
        } catch (e: Exception) {
            failures += "$name: ${e.javaClass.simpleName}${(e as? AgentApiException)?.let { " ${it.status} ${it.code ?: ""}".trimEnd() } ?: ""}"
            if (transient(e)) retry = true
            null
        }
        // Commands first: a waiting lock is the most urgent thing a wake-up can be for.
        val handled = step("commands") { pollCommands() }
        val hardening = step("hardening") { hardening() }
        val management = step("management-state") { reportManagement() } ?: false
        val registered = step("push-token") { registerToken() } ?: false
        return Outcome(handled, hardening, registered, failures, retry, management)
    }

    private fun hardening(): Int? {
        val last = memory.reportedHardening()?.takeIf { now() - it.second < DAY_MS }?.first
        val reported = syncHardening(last) ?: return null
        memory.rememberHardening(reported, now())
        return reported
    }

    private fun reportManagement(): Boolean {
        val report = managementReport() ?: return false
        val hash = sha256(deviceId + "|" + keyId + "|" + listOf("managementMode", "adminActive", "deviceSecure", "apiLevel").joinToString("|") { report.opt(it).toString() })
        val previous = memory.reportedManagement()
        if (previous != null && previous.first == hash && now() - previous.second < MANAGEMENT_EVERY_MS) return false
        api.post(MANAGEMENT_PATH, JSONObject().put("report", report))
        memory.rememberManagement(hash, now())
        return true
    }

    private fun registerToken(): Boolean {
        val token = currentToken()?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        val hash = sha256("$deviceId|$token")
        val previous = memory.registeredToken()
        if (previous != null && previous.first == hash && now() - previous.second < DAY_MS) return false
        api.post(PUSH_TOKEN_PATH, JSONObject().put("token", token))
        memory.rememberToken(hash, now())
        return true
    }

    companion object {
        const val PUSH_TOKEN_PATH = "/api/v1/r7/agent/push-token"
        const val DAY_MS = 24L * 60 * 60 * 1000
        const val MANAGEMENT_PATH = "/api/v1/r7/agent/management-state"
        /** The server needs a report under 24 hours old; every 6 hours leaves room for missed check-ins. */
        const val MANAGEMENT_EVERY_MS = 6L * 60 * 60 * 1000

        /** Worth another attempt later: the network, rate limiting or a server error. A refusal (other 4xx) will not change by retrying. */
        fun transient(e: Exception): Boolean = when (e) {
            is AgentApiException -> e.status == 408 || e.status == 429 || e.status >= 500
            is IOException -> true
            else -> false
        }

        fun sha256(text: String): String =
            MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }
}
