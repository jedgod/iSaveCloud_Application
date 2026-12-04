package com.isavecloud.agent.enroll

import com.isavecloud.agent.r6.AgentApiException
import com.isavecloud.agent.r6.HttpTransport
import com.isavecloud.agent.r6.R6RequestSigner
import com.isavecloud.agent.r6.R6SignedAgentApi
import com.isavecloud.agent.r6.SigningKey
import org.json.JSONObject
import java.io.IOException

/** Result of one signed request to the server. Only [Ok] means the server verified this device's hardware-key signature. */
sealed class LinkResult {
    data class Ok(val pendingCommands: Int) : LinkResult()
    data class Refused(val status: Int, val code: String?) : LinkResult()
    object Unreachable : LinkResult()
}

/**
 * Proves the enrolled key works against the running server: one signed `commands/pull` with NO account token. It only counts the commands
 * and never acts on them (a pulled command is leased briefly and delivered again later), so use a test device record. Used for the
 * physical-device certification step "signed HTTP request without an owner session".
 */
class SignedLinkCheck(private val transport: HttpTransport) {
    fun run(state: EnrolledState, key: SigningKey): LinkResult {
        val api = R6SignedAgentApi(state.baseUrl, R6RequestSigner(state.keyId, state.deviceId, key), transport)
        return try {
            val json: JSONObject = api.post("/api/v1/r7/agent/commands/pull", JSONObject())
            val commands = json.optJSONArray("commands") ?: return LinkResult.Refused(200, "UNEXPECTED_RESPONSE")
            LinkResult.Ok(commands.length())
        } catch (e: AgentApiException) {
            LinkResult.Refused(e.status, e.code)
        } catch (e: IOException) {
            LinkResult.Unreachable
        }
    }
}
