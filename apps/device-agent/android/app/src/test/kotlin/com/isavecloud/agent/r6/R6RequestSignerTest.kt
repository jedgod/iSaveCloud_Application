package com.isavecloud.agent.r6

import com.isavecloud.agent.r6.R6Canonical.sha256Hex
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Base64

/** The signer against the server's own test vectors, with a software P-256 key standing in for the Keystore key (the signing code path is the same). */
class R6RequestSignerTest {
    private val now = Instant.ofEpochMilli(1_790_000_000_000L)
    private val clock: Clock = Clock.fixed(now, ZoneOffset.UTC)

    private fun keyPair(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    private fun softwareKey(pair: KeyPair) = object : SigningKey {
        override fun sign(message: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").apply { initSign(pair.private); update(message) }.sign()
    }

    private fun verifies(publicKey: PublicKey, message: String, signature: ByteArray): Boolean =
        Signature.getInstance("SHA256withECDSA").apply { initVerify(publicKey); update(message.toByteArray(Charsets.UTF_8)) }.verify(signature)

    private fun vectors(): JSONArray {
        val text = javaClass.classLoader!!.getResourceAsStream("r6-v2-canonical.json")!!.bufferedReader().readText()
        return JSONObject(text).getJSONArray("cases")
    }

    @Test fun canonicalMessageMatchesEveryServerVector() {
        val cases = vectors()
        assertTrue(cases.length() >= 5)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val actual = R6Canonical.message(c.getString("method"), c.getString("target"), c.getString("deviceId"), c.getString("timestamp"), c.getString("nonce"), c.getString("body").toByteArray(Charsets.UTF_8))
            assertEquals(c.getString("name"), c.getString("expectedMessage"), actual)
        }
    }

    @Test fun signatureIsDerEcdsaThatVerifiesOverTheCanonicalMessageAndOnlyThat() {
        val pair = keyPair()
        val signer = R6RequestSigner("key-1", "dev-1", softwareKey(pair), clock)
        val body = "{\"a\":1}".toByteArray()
        val signed = signer.sign("POST", "/api/v1/r7/agent/commands/pull", "1790000000000", "0123456789abcdef01234567", body)
        val message = R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-1", "1790000000000", "0123456789abcdef01234567", body)
        assertTrue(verifies(pair.public, message, signed.signature))
        // The server refuses signatures shorter than 8 or longer than 80 bytes; a DER P-256 signature is about 70.
        assertTrue(signed.signature.size in 8..80)
        for (changed in listOf(
            R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull?x=1", "dev-1", "1790000000000", "0123456789abcdef01234567", body),
            R6Canonical.message("GET", "/api/v1/r7/agent/commands/pull", "dev-1", "1790000000000", "0123456789abcdef01234567", body),
            R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-2", "1790000000000", "0123456789abcdef01234567", body),
            R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-1", "1790000000001", "0123456789abcdef01234567", body),
            R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-1", "1790000000000", "other-nonce", body),
            R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-1", "1790000000000", "0123456789abcdef01234567", "{\"a\":2}".toByteArray()),
        )) assertFalse(verifies(pair.public, changed, signed.signature))
        assertFalse(verifies(keyPair().public, message, signed.signature))
    }

    @Test fun headersUseTheR6WireNamesAndBase64UrlWithoutPadding() {
        val signed = R6RequestSigner("key-1", "dev-1", softwareKey(keyPair()), clock).sign("POST", "/a", "1790000000000", "n1", ByteArray(0))
        assertEquals(setOf("x-r6-key-id", "x-r6-device-id", "x-r6-nonce", "x-r6-timestamp", "x-r6-signature"), signed.headers().keys)
        assertEquals("key-1", signed.headers()["x-r6-key-id"])
        val value = signed.headers()["x-r6-signature"]!!
        assertTrue(value.matches(Regex("[A-Za-z0-9_-]+")))
        assertTrue(Base64.getUrlDecoder().decode(value).contentEquals(signed.signature))
    }

    @Test fun freshRequestsGetUniqueSingleUseNoncesAndTheCurrentTime() {
        val signer = R6RequestSigner("key-1", "dev-1", softwareKey(keyPair()), clock)
        val nonces = (1..500).map { signer.signNow("POST", "/a", ByteArray(0)).nonce }
        assertEquals(500, nonces.toSet().size)
        assertTrue(nonces.all { it.matches(Regex("[0-9a-f]{24}")) })
        assertEquals("1790000000000", signer.signNow("POST", "/a", ByteArray(0)).timestamp)
    }

    @Test fun requestsTheServerWouldRefuseAreRefusedBeforeSigning() {
        val signer = R6RequestSigner("key-1", "dev-1", softwareKey(keyPair()), clock)
        fun refused(timestamp: String = "1790000000000", target: String = "/a", nonce: String = "n") {
            try { signer.sign("POST", target, timestamp, nonce, ByteArray(0)); fail("should have been refused: $timestamp $target $nonce") } catch (expected: IllegalArgumentException) { }
        }
        refused(timestamp = "1789999939999")               // older than the server's 60 s window
        refused(timestamp = "1790000060001")               // too far in the future
        refused(timestamp = "soon")
        refused(nonce = "")
        refused(nonce = "x".repeat(129))
        for (target in listOf("a/b", "/a//b", "/a/../b", "/a/./b", "/a/%2e%2e/b", "/a%2Fb", "/a%5Cb", "/a%00", "/a#frag", "/a\\b", "/a\nb")) refused(target = target)
        signer.sign("POST", "/ok?q=1&r=2", "1790000060000", "n", ByteArray(0))   // exactly on the window edge is accepted
    }

    @Test fun anUnenrolledDeviceCannotSign() {
        try { R6RequestSigner("", "dev-1", softwareKey(keyPair()), clock); fail("no key id") } catch (expected: IllegalArgumentException) { }
    }

    @Test fun enrollmentBodyMatchesTheServerSchema() {
        val chain = listOf("TEFG", "TEFH")
        val key = AttestedKey("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n", chain, KeyProtection(true, "TRUSTED_ENVIRONMENT", false, false))
        val body = JSONObject(R6Enrollment.body("dev-1", "challenge-1", key))
        assertEquals("android", body.getString("platform"))
        assertEquals("dev-1", body.getString("deviceId"))
        assertEquals("challenge-1", body.getString("challenge"))
        assertEquals(key.publicKeyPem, body.getString("publicKeyPem"))
        // evidence is a JSON STRING holding {"chain":[...]} (the server JSON.parse()s it)
        assertEquals(chain, JSONObject(body.getString("evidence")).getJSONArray("chain").let { a -> (0 until a.length()).map { a.getString(it) } })
    }

    @Test fun signedApiSendsTheSignedBytesWithAllR6HeadersAndNoAccountToken() {
        val pair = keyPair()
        val sent = mutableListOf<Triple<String, Map<String, String>, ByteArray>>()
        val transport = HttpTransport { url, headers, body -> sent.add(Triple(url, headers, body)); 200 to "{\"commands\":[]}" }
        val api = R6SignedAgentApi("https://api.example.test/", R6RequestSigner("key-1", "dev-1", softwareKey(pair), clock), transport)
        api.post("/api/v1/r7/agent/commands/pull", JSONObject())
        val (url, headers, body) = sent.single()
        assertEquals("https://api.example.test/api/v1/r7/agent/commands/pull", url)
        assertNull("the agent must not carry an owner login token", headers["Authorization"])
        assertNull(headers.keys.firstOrNull { it.equals("authorization", ignoreCase = true) })
        assertEquals("application/json", headers["Content-Type"])
        // The signature covers exactly the bytes that were sent.
        val message = R6Canonical.message("POST", "/api/v1/r7/agent/commands/pull", "dev-1", headers["x-r6-timestamp"]!!, headers["x-r6-nonce"]!!, body)
        assertTrue(verifies(pair.public, message, Base64.getUrlDecoder().decode(headers["x-r6-signature"]!!)))
        assertEquals(sha256Hex(body), sha256Hex("{}".toByteArray()))
    }

    @Test fun signedApiReportsServerRefusalsWithTheirCode() {
        val transport = HttpTransport { _, _, _ -> 403 to "{\"code\":\"BAD_DEVICE_SIGNATURE\",\"error\":\"Device signature is invalid\"}" }
        val api = R6SignedAgentApi("https://api.example.test", R6RequestSigner("key-1", "dev-1", softwareKey(keyPair()), clock), transport)
        try { api.post("/a", JSONObject()); fail("a 403 must throw") } catch (e: AgentApiException) {
            assertEquals(403, e.status)
            assertEquals("BAD_DEVICE_SIGNATURE", e.code)
        }
    }

    /** Writes signed requests, with the public key, for the server test to verify with the real R6 code (see test/r6-android-signer.cross.unit.test.js). */
    @Test fun writeSignedRequestsForTheServerToVerify() {
        val pair = keyPair()
        val signer = R6RequestSigner("00000000-0000-4000-8000-0000000000aa", "dev-android-1", softwareKey(pair), clock)
        val cases = JSONArray()
        for ((method, target, body) in listOf(
            Triple("POST", "/api/v1/r7/agent/commands/pull", "{}"),
            Triple("POST", "/api/v1/r7/agent/commands/11111111-1111-4111-8111-111111111111/ack", "{\"receiptHash\":\"${"ab".repeat(32)}\",\"outcome\":\"executed\"}"),
            Triple("POST", "/api/v1/r7/agent/commands/11111111-1111-4111-8111-111111111111/result", "{\"evidence\":{\"method\":\"DevicePolicyManager.lockNow\",\"observedAt\":\"2026-12-03T10:00:00.000Z\"}}"),
            Triple("POST", "/api/v1/r7/agent/commands/pull?since=1", "{}"),
        )) {
            val nonce = "%024x".format(cases.length() + 1)
            val signed = signer.sign(method, target, "1790000000000", nonce, body.toByteArray(Charsets.UTF_8))
            cases.put(JSONObject().put("method", method).put("target", target).put("body", body).put("deviceId", signer.deviceId()).put("keyId", signer.keyId())
                .put("timestamp", signed.timestamp).put("nonce", signed.nonce).put("signature", signed.signatureHeaderValue()))
        }
        val out = File("build/fixtures").apply { mkdirs() }.resolve("android-signed-requests.json")
        out.writeText(JSONObject().put("publicKeyPem", R6Pem.fromSpki(pair.public.encoded)).put("cases", cases).toString(2) + "\n")
        assertTrue(out.length() > 0)
        assertNotEquals(0, cases.length())
    }
}
