package com.isavecloud.agent.r6

import com.isavecloud.agent.SignedAgentApi
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The owner's session token. R7 agent routes need the signed device AND the owner session (the server binds the key to its owner). */
fun interface AuthTokenProvider {
    fun accessToken(): String
}

class AgentApiException(val status: Int, val code: String?, message: String) : Exception(message)

fun interface HttpTransport {
    /** POSTs [body] with [headers] and returns (status, response text). */
    fun post(url: String, headers: Map<String, String>, body: ByteArray): Pair<Int, String>
}

class UrlConnectionTransport(private val timeoutMs: Int = 15_000) : HttpTransport {
    override fun post(url: String, headers: Map<String, String>, body: ByteArray): Pair<Int, String> {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.instanceFollowRedirects = false // a redirect would change the signed target
            connection.doOutput = true
            headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
            connection.outputStream.use { it.write(body) }
            val stream = if (connection.responseCode < 400) connection.inputStream else connection.errorStream
            return connection.responseCode to (stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally { connection.disconnect() }
    }
}

/**
 * The agent's signed connection to the R7 API. [baseUrl] is scheme and host only: the signed target is the path the server receives, so a
 * path prefix belongs in [path], never in the base (a proxy that strips a prefix is handled by the server's fixed R6_EXTERNAL_PATH_PREFIX).
 * The body is serialized once and the same bytes are signed and sent.
 */
class R6SignedAgentApi(
    private val baseUrl: String,
    private val signer: DeviceRequestSigner,
    private val auth: AuthTokenProvider,
    private val transport: HttpTransport = UrlConnectionTransport(),
) : SignedAgentApi {
    override fun post(path: String, body: JSONObject): JSONObject {
        val bytes = body.toString().toByteArray(Charsets.UTF_8)
        val signed = signer.signNow("POST", path, bytes)
        val headers = signed.headers() + mapOf("Authorization" to "Bearer ${auth.accessToken()}", "Content-Type" to "application/json")
        val (status, text) = transport.post(baseUrl.trimEnd('/') + path, headers, bytes)
        val json = runCatching { JSONObject(text.ifEmpty { "{}" }) }.getOrDefault(JSONObject())
        if (status !in 200..299) throw AgentApiException(status, json.optString("code").ifEmpty { null }, "The server refused the request ($status)")
        return json
    }
}
