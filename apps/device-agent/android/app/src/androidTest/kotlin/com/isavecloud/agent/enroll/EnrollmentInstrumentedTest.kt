package com.isavecloud.agent.enroll

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.isavecloud.agent.r6.HttpTransport
import com.isavecloud.agent.r6.KeystoreDeviceKey
import com.isavecloud.agent.r6.UrlConnectionTransport
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Base64

/**
 * Enrollment on the selected device with the REAL Android Keystore and its REAL attestation chain.
 *  - The server is a recording fake in the first test, so no account, server or real authorization is needed: it proves what this device sends.
 *  - The second test talks to a running server and is skipped unless the three arguments are given:
 *      -Pandroid.testInstrumentationRunnerArguments.agentBaseUrl=... .agentDeviceId=... .agentAuthCode=...
 *    It needs a server that trusts Google's attestation roots, a registered com.isavecloud.agent identity, and a fresh owner-issued code.
 */
@RunWith(AndroidJUnit4::class)
class EnrollmentInstrumentedTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val keys = KeystoreDeviceKey(context)
    private val code = "T".repeat(43)
    private val created = mutableListOf<String>()

    @After fun cleanUp() { created.forEach { keys.delete(it) } }

    private class Memory : EnrollmentStore {
        var state: EnrolledState? = null
        override fun load() = state
        override fun save(state: EnrolledState) { this.state = state }
        override fun clear() { state = null }
    }

    @Test fun theRealKeystoreEvidenceIsSentWithTheCodeAsChallengeAndNoOwnerToken() {
        val sent = mutableListOf<Triple<String, Map<String, String>, String>>()
        val transport = HttpTransport { url, headers, body -> sent.add(Triple(url, headers, String(body))); 201 to "{\"keyId\":\"11111111-2222-4333-8444-555555555555\",\"status\":\"enrolled\"}" }
        val store = Memory()
        val result = EnrollmentClient(keys, transport, store, { KeystoreDeviceKey.aliasFor("enroll-instrumented-$it") }).enroll("test-device", code, "https://api.example.test", false)
        (result as? EnrollmentResult.Enrolled)?.let { created.add(it.state.keyAlias) }

        val protection = (result as? EnrollmentResult.Enrolled)?.state
        println("Enrollment on this device: ${result::class.simpleName}, level=${protection?.securityLevel}")
        when (result) {
            is EnrollmentResult.Enrolled -> {
                val (url, headers, body) = sent.single()
                assertEquals("https://api.example.test/api/v1/device-agent/enrollment/enroll", url)
                assertNull(headers.keys.firstOrNull { it.equals("authorization", ignoreCase = true) })
                val chain = JSONObject(JSONObject(body).getString("evidence")).getJSONArray("chain")
                assertTrue("a real attestation chain has at least a leaf and a root", chain.length() >= 2)
                // The leaf certificate's attestation extension carries the challenge, so the code appears in its DER bytes.
                val leaf = Base64.getDecoder().decode(chain.getString(0))
                assertTrue("the authorization code is the attestation challenge", indexOf(leaf, code.toByteArray()) >= 0)
                assertTrue(keys.has(result.state.keyAlias))
            }
            is EnrollmentResult.Failed -> {
                // A device without secure hardware must say so and send nothing. It must not pretend.
                assertEquals(Failure.HARDWARE_KEY_REQUIRED, result.failure)
                assertTrue(sent.isEmpty()); assertNull(store.state)
            }
        }
    }

    @Test fun enrollmentAgainstARunningServer() {
        val args = InstrumentationRegistry.getArguments()
        val base = args.getString("agentBaseUrl"); val device = args.getString("agentDeviceId"); val auth = args.getString("agentAuthCode")
        assumeTrue("agentBaseUrl, agentDeviceId and agentAuthCode are required for the live enrollment test", !base.isNullOrBlank() && !device.isNullOrBlank() && !auth.isNullOrBlank())
        val store = Memory()
        val result = EnrollmentClient(keys, UrlConnectionTransport(), store, KeystoreDeviceKey.Companion::aliasFor).enroll(device!!, auth!!, base!!, allowCleartext = true)
        (result as? EnrollmentResult.Enrolled)?.let { created.add(it.state.keyAlias) } // test key removed locally; the server key must be revoked by the owner
        assertTrue(result.toString().replace(auth, "<code>"), result is EnrollmentResult.Enrolled)
    }

    private fun indexOf(haystack: ByteArray, needle: ByteArray): Int {
        outer@ for (i in 0..haystack.size - needle.size) { for (j in needle.indices) if (haystack[i + j] != needle[j]) continue@outer; return i }
        return -1
    }
}
