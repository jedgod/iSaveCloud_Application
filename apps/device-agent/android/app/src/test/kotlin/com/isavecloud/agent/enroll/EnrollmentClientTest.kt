package com.isavecloud.agent.enroll

import com.isavecloud.agent.r6.AttestedKey
import com.isavecloud.agent.r6.AttestingKeyGenerator
import com.isavecloud.agent.r6.HttpTransport
import com.isavecloud.agent.r6.KeyProtection
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

/** The enrollment client with fakes for the Keystore, the network and storage. The server's own refusals are tested against PostgreSQL (r6-agent-applications.integration.test.js). */
class EnrollmentClientTest {
    private val code = "A".repeat(43)
    private val keyId = "11111111-2222-4333-8444-555555555555"
    private val clock: Clock = Clock.fixed(Instant.ofEpochMilli(1_790_000_000_000L), ZoneOffset.UTC)

    private class FakeKeys(var hardware: Boolean = true, var failOnGenerate: Boolean = false) : AttestingKeyGenerator {
        val alive = mutableSetOf<String>(); val challenges = mutableListOf<String>()
        override fun generate(alias: String, challenge: String): AttestedKey {
            if (failOnGenerate) throw IllegalStateException("no attestation")
            alive.add(alias); challenges.add(challenge)
            return AttestedKey("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n", listOf("Y2VydDE="), KeyProtection(hardware, if (hardware) "TRUSTED_ENVIRONMENT" else "SOFTWARE", false, false))
        }
        override fun delete(alias: String) { alive.remove(alias) }
    }
    private class MemoryStore : EnrollmentStore {
        var state: EnrolledState? = null
        override fun load() = state
        override fun save(state: EnrolledState) { this.state = state }
        override fun clear() { state = null }
    }
    private class Recorder(val reply: () -> Pair<Int, String>) : HttpTransport {
        val calls = mutableListOf<Triple<String, Map<String, String>, String>>()
        override fun post(url: String, headers: Map<String, String>, body: ByteArray): Pair<Int, String> { calls.add(Triple(url, headers, String(body))); return reply() }
    }

    private var counter = 0
    private fun suffix() = "n${counter++}"
    private fun client(keys: FakeKeys, transport: HttpTransport, store: MemoryStore) = EnrollmentClient(keys, transport, store, { "alias_$it" }, clock, ::suffix)
    private fun ok() = Recorder { 201 to "{\"keyId\":\"$keyId\",\"status\":\"enrolled\"}" }
    private fun enroll(c: EnrollmentClient, device: String = "dev-1", authorization: String = code, url: String = "https://api.example.test") = c.enroll(device, authorization, url, allowCleartext = false)

    @Test fun emptyOrMalformedCodesAreRefusedLocallyAndNothingIsCreatedOrSent() {
        val keys = FakeKeys(); val net = ok(); val store = MemoryStore(); val c = client(keys, net, store)
        for (bad in listOf("", "   ", "short", "A".repeat(42), "A".repeat(44), "A".repeat(42) + "!", "A".repeat(42) + " x", "A".repeat(21) + "\n" + "A".repeat(21))) {
            val r = enroll(c, authorization = bad)
            assertTrue("'$bad'", r is EnrollmentResult.Failed && r.failure == Failure.INVALID_INPUT && r.code == CodeState.UNUSED)
        }
        assertTrue(net.calls.isEmpty()); assertTrue(keys.alive.isEmpty()); assertNull(store.state)
    }

    @Test fun deviceIdAndServerAddressAreValidatedLocally() {
        val c = client(FakeKeys(), ok(), MemoryStore())
        assertEquals(Failure.INVALID_INPUT, (enroll(c, device = "") as EnrollmentResult.Failed).failure)
        assertEquals(Failure.INVALID_INPUT, (enroll(c, device = "a b") as EnrollmentResult.Failed).failure)
        for (url in listOf("", "api.example.test", "http://api.example.test", "ftp://x", "https://user:pw@api.example.test", "https://api.example.test/path", "https://api.example.test?x=1"))
            assertEquals(url, Failure.INVALID_INPUT, (enroll(c, url = url) as EnrollmentResult.Failed).failure)
        // cleartext only for local development hosts and only when allowed
        assertNull(EnrollmentInput.baseUrl("http://10.0.2.2:4111", false))
        assertEquals("http://10.0.2.2:4111", EnrollmentInput.baseUrl("http://10.0.2.2:4111", true))
        assertNull(EnrollmentInput.baseUrl("http://api.example.test", true))
    }

    @Test fun successfulEnrollmentSendsTheRealEvidenceWithNoOwnerTokenAndStoresOnlyNonSecretState() {
        val keys = FakeKeys(); val net = ok(); val store = MemoryStore()
        val r = enroll(client(keys, net, store)) as EnrollmentResult.Enrolled
        val (url, headers, body) = net.calls.single()
        assertEquals("https://api.example.test/api/v1/device-agent/enrollment/enroll", url)
        assertNull(headers.keys.firstOrNull { it.equals("authorization", ignoreCase = true) })
        val json = JSONObject(body)
        assertEquals(setOf("deviceId", "authorization", "publicKeyPem", "evidence"), json.keys().asSequence().toSet()) // no owner id, no platform choice
        assertEquals(code, json.getString("authorization"))
        assertEquals(listOf(code), keys.challenges) // the code is the attestation challenge
        assertEquals("Y2VydDE=", JSONObject(json.getString("evidence")).getJSONArray("chain").getString(0))
        assertEquals(keyId, r.state.keyId)
        assertEquals(r.state, store.state)
        assertFalse(store.state.toString().contains(code))
        assertEquals(setOf(r.state.keyAlias), keys.alive)
    }

    @Test fun aSoftwareOnlyKeyIsReportedAndNothingIsSent() {
        val keys = FakeKeys(hardware = false); val net = ok(); val store = MemoryStore()
        val r = enroll(client(keys, net, store)) as EnrollmentResult.Failed
        assertEquals(Failure.HARDWARE_KEY_REQUIRED, r.failure); assertEquals(CodeState.UNUSED, r.code)
        assertTrue(net.calls.isEmpty()); assertTrue(keys.alive.isEmpty()); assertNull(store.state)
        val broken = enroll(client(FakeKeys(failOnGenerate = true), net, store)) as EnrollmentResult.Failed
        assertEquals(Failure.HARDWARE_KEY_REQUIRED, broken.failure); assertNull(store.state)
    }

    @Test fun onlyTheEmulatorTestSwitchLetsASoftwareKeyBeSentAndTheServerStillDecides() {
        val net = ok(); val store = MemoryStore()
        val off = EnrollmentClient(FakeKeys(hardware = false), net, store, { "alias_$it" }, clock, ::suffix)
        assertEquals(Failure.HARDWARE_KEY_REQUIRED, (enroll(off) as EnrollmentResult.Failed).failure) // the default refuses
        assertTrue(net.calls.isEmpty())
        val on = EnrollmentClient(FakeKeys(hardware = false), net, store, { "alias_$it" }, clock, ::suffix, allowSoftwareKeyForEmulatorTest = true)
        val r = enroll(on) as EnrollmentResult.Enrolled
        assertEquals("SOFTWARE", r.state.securityLevel) // recorded honestly as a software key
        assertEquals(1, net.calls.size)
    }

    @Test fun serverRefusalsNeverLeaveAnEnrolledStateOrAKey() {
        val cases = listOf(
            Triple(403, "CHALLENGE_INVALID", Failure.CODE_REJECTED), // expired, reused, or the wrong device
            Triple(403, "AGENT_APPLICATION_NOT_APPROVED", Failure.APPLICATION_NOT_APPROVED),
            Triple(403, "ATTESTATION_WRONG_APP", Failure.ATTESTATION_REJECTED),
            Triple(403, "ATTESTATION_WRONG_SIGNER", Failure.ATTESTATION_REJECTED),
            Triple(403, "ATTESTATION_SOFTWARE_ONLY", Failure.ATTESTATION_REJECTED),
            Triple(409, "KEY_ALREADY_ENROLLED", Failure.KEY_CONFLICT),
            Triple(404, "DEVICE_NOT_FOUND", Failure.DEVICE_REJECTED),
            Triple(503, "", Failure.SERVER_ERROR),
        )
        for ((status, serverCode, expected) in cases) {
            val keys = FakeKeys(); val store = MemoryStore()
            val r = enroll(client(keys, Recorder { status to "{\"code\":\"$serverCode\"}" }, store)) as EnrollmentResult.Failed
            assertEquals(serverCode, expected, r.failure)
            assertEquals(CodeState.CONSUMED_OR_UNKNOWN, r.code)
            assertTrue(r.message.isNotBlank()); assertNull(store.state); assertTrue(keys.alive.isEmpty())
        }
        assertTrue("the owner is told to ask for a new code", (enroll(client(FakeKeys(), Recorder { 403 to "{\"code\":\"CHALLENGE_INVALID\"}" }, MemoryStore())) as EnrollmentResult.Failed).message.contains("new code"))
    }

    @Test fun aRateLimitDoesNotClaimTheCodeIsUsed() {
        val r = enroll(client(FakeKeys(), Recorder { 429 to "{}" }, MemoryStore())) as EnrollmentResult.Failed
        assertEquals(Failure.RATE_LIMITED, r.failure); assertEquals(CodeState.UNUSED, r.code)
    }

    @Test fun aNetworkInterruptionNeverProducesAnEnrolledState() {
        val keys = FakeKeys(); val store = MemoryStore()
        val r = enroll(client(keys, Recorder { throw IOException("reset") }, store)) as EnrollmentResult.Failed
        assertEquals(Failure.NETWORK, r.failure); assertEquals(CodeState.CONSUMED_OR_UNKNOWN, r.code)
        assertNull(store.state); assertTrue(keys.alive.isEmpty())
        assertTrue(r.message.contains("NOT enrolled"))
    }

    @Test fun aSuccessResponseWithoutAValidKeyIdIsNotEnrollment() {
        for (reply in listOf("{}", "{\"status\":\"enrolled\"}", "{\"keyId\":\"x\",\"status\":\"enrolled\"}", "{\"keyId\":\"$keyId\",\"status\":\"pending\"}", "not json")) {
            val keys = FakeKeys(); val store = MemoryStore()
            val r = enroll(client(keys, Recorder { 201 to reply }, store)) as EnrollmentResult.Failed
            assertEquals(reply, Failure.BAD_RESPONSE, r.failure); assertNull(store.state); assertTrue(keys.alive.isEmpty())
        }
    }

    @Test fun aFailedReEnrollmentKeepsTheEarlierEnrolledKey() {
        val keys = FakeKeys(); val store = MemoryStore()
        val first = enroll(client(keys, ok(), store)) as EnrollmentResult.Enrolled
        val failed = client(keys, Recorder { 403 to "{\"code\":\"CHALLENGE_INVALID\"}" }, store).enroll("dev-1", "B".repeat(43), "https://api.example.test", false)
        assertTrue(failed is EnrollmentResult.Failed)
        assertEquals(first.state, store.state); assertEquals(setOf(first.state.keyAlias), keys.alive)
        assertNotNull(store.state)
    }

    @Test fun aSuccessfulRotationReplacesTheOldKey() {
        val keys = FakeKeys(); val store = MemoryStore()
        val first = enroll(client(keys, ok(), store)) as EnrollmentResult.Enrolled
        val later = client(keys, ok(), store)
        val second = later.enroll("dev-1", "B".repeat(43), "https://api.example.test", false) as EnrollmentResult.Enrolled
        assertEquals(setOf(second.state.keyAlias), keys.alive)
        assertTrue(first.state.keyAlias != second.state.keyAlias)
    }
}
