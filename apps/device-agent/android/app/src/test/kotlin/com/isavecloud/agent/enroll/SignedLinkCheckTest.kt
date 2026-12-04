package com.isavecloud.agent.enroll

import com.isavecloud.agent.r6.HttpTransport
import com.isavecloud.agent.r6.SigningKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec

class SignedLinkCheckTest {
    private val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    private val key = object : SigningKey { override fun sign(message: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").apply { initSign(pair.private); update(message) }.sign() }
    private val state = EnrolledState("dev-1", "11111111-2222-4333-8444-555555555555", "alias", 0, "TRUSTED_ENVIRONMENT", false, "https://api.example.test")

    @Test fun anAcceptedSignedPullIsOkAndCarriesNoAccountToken() {
        val seen = mutableListOf<Pair<String, Map<String, String>>>()
        val r = SignedLinkCheck(HttpTransport { url, headers, _ -> seen.add(url to headers); 200 to "{\"commands\":[{\"id\":\"a\"},{\"id\":\"b\"}]}" }).run(state, key)
        assertEquals(LinkResult.Ok(2), r)
        val (url, headers) = seen.single()
        assertEquals("https://api.example.test/api/v1/r7/agent/commands/pull", url)
        assertNull(headers.keys.firstOrNull { it.equals("authorization", ignoreCase = true) })
        assertEquals(state.keyId, headers["x-r6-key-id"]); assertEquals("dev-1", headers["x-r6-device-id"])
        assertTrue(headers["x-r6-signature"]!!.isNotEmpty())
    }

    @Test fun refusalsAndOutagesAreNeverReportedAsSuccess() {
        assertEquals(LinkResult.Refused(403, "AGENT_APPLICATION_NOT_APPROVED"), SignedLinkCheck(HttpTransport { _, _, _ -> 403 to "{\"code\":\"AGENT_APPLICATION_NOT_APPROVED\"}" }).run(state, key))
        assertEquals(LinkResult.Refused(200, "UNEXPECTED_RESPONSE"), SignedLinkCheck(HttpTransport { _, _, _ -> 200 to "{}" }).run(state, key))
        assertEquals(LinkResult.Unreachable, SignedLinkCheck(HttpTransport { _, _, _ -> throw IOException("down") }).run(state, key))
    }
}
