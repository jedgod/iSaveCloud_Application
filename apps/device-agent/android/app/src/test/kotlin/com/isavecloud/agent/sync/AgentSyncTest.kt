package com.isavecloud.agent.sync

import com.isavecloud.agent.SignedAgentApi
import com.isavecloud.agent.r6.AgentApiException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class AgentSyncTest {
    private class Memory : AgentSyncMemory {
        var token: Pair<String, Long>? = null; var hardening: Pair<Int, Long>? = null
        override fun registeredToken() = token
        override fun rememberToken(hash: String, atMs: Long) { token = hash to atMs }
        override fun reportedHardening() = hardening
        override fun rememberHardening(version: Int, atMs: Long) { hardening = version to atMs }
        var management: Pair<String, Long>? = null
        override fun reportedManagement() = management
        override fun rememberManagement(hash: String, atMs: Long) { management = hash to atMs }
    }
    private class Api(val fail: Exception? = null) : SignedAgentApi {
        val sent = mutableListOf<Pair<String, JSONObject>>()
        override fun post(path: String, body: JSONObject): JSONObject { fail?.let { throw it }; sent += path to body; return JSONObject() }
    }

    private var clock = 1_000_000L
    private val day = AgentSync.DAY_MS
    private val token = "fcm-token-123456789012345"

    private fun sync(api: Api = Api(), memory: Memory = Memory(), tok: String? = token, poll: () -> Int = { 0 }, hardening: (Int?) -> Int? = { null }) =
        AgentSync(api, "dev-1", memory, { tok }, poll, hardening) { clock }

    @Test fun runsAllThreeStepsAndRegistersTheTokenOverTheSignedApi() {
        val api = Api(); val memory = Memory(); val calls = mutableListOf<String>()
        val out = sync(api, memory, poll = { calls += "commands"; 2 }, hardening = { calls += "hardening"; 7 }).runOnce()
        assertEquals(listOf("commands", "hardening"), calls)
        assertEquals(2, out.commandsHandled); assertEquals(7, out.hardeningReported); assertTrue(out.tokenRegistered); assertTrue(out.ok)
        assertEquals(AgentSync.PUSH_TOKEN_PATH, api.sent.single().first)
        assertEquals(token, api.sent.single().second.getString("token"))
        assertEquals(7 to clock, memory.hardening)
        // Only a hash of device and token is remembered.
        assertEquals(AgentSync.sha256("dev-1|$token"), memory.token!!.first)
    }

    @Test fun theTokenIsSentOnlyWhenItChangedOrOnceADay() {
        val api = Api(); val memory = Memory()
        sync(api, memory).runOnce()
        clock += day - 1
        assertFalse(sync(api, memory).runOnce().tokenRegistered)
        assertTrue(sync(api, memory, tok = "rotated-token-12345678901234").runOnce().tokenRegistered)
        clock += day
        assertTrue(sync(api, memory, tok = "rotated-token-12345678901234").runOnce().tokenRegistered)
        assertEquals(3, api.sent.size)
    }

    @Test fun aReEnrolledDeviceRegistersTheSameTokenAgain() {
        val api = Api(); val memory = Memory()
        sync(api, memory).runOnce()
        assertTrue(AgentSync(api, "dev-2", memory, { token }, { 0 }, { null }) { clock }.runOnce().tokenRegistered)
    }

    @Test fun withoutFirebaseThereIsNoTokenAndTheOtherStepsStillRun() {
        val api = Api()
        val out = sync(api, tok = null, poll = { 1 }).runOnce()
        assertFalse(out.tokenRegistered); assertEquals(1, out.commandsHandled); assertTrue(out.ok); assertTrue(api.sent.isEmpty())
    }

    @Test fun hardeningPassesTheLastReportedVersionAndReChecksItAfterADay() {
        val memory = Memory().apply { hardening = 3 to clock }
        val seen = mutableListOf<Int?>()
        sync(memory = memory, hardening = { seen += it; null }).runOnce()
        clock += day
        sync(memory = memory, hardening = { seen += it; null }).runOnce()
        assertEquals(listOf<Int?>(3, null), seen)
        // Nothing reported: the memory is unchanged.
        assertEquals(3, memory.hardening!!.first)
    }

    @Test fun oneFailingStepDoesNotStopTheOthers() {
        val calls = mutableListOf<String>()
        val out = sync(poll = { throw IOException("offline") }, hardening = { calls += "hardening"; null }).runOnce()
        assertEquals(listOf("hardening"), calls)
        assertNull(out.commandsHandled); assertTrue(out.tokenRegistered)
        assertEquals(listOf("commands: IOException"), out.failures)
        assertTrue(out.retry)
    }

    @Test fun onlyTransientFailuresAskForARetry() {
        assertTrue(sync(poll = { throw AgentApiException(503, null, "busy") }).runOnce().retry)
        assertTrue(sync(poll = { throw AgentApiException(429, "RATE_LIMITED", "slow down") }).runOnce().retry)
        val refused = sync(poll = { throw AgentApiException(403, "DEVICE_NOT_VERIFIED", "no") }).runOnce()
        assertFalse(refused.retry)
        assertEquals(listOf("commands: AgentApiException 403 DEVICE_NOT_VERIFIED"), refused.failures)
    }

    @Test fun aRefusedTokenIsNotRememberedSoItIsTriedAgain() {
        val memory = Memory()
        val out = sync(Api(fail = AgentApiException(400, "BAD_TOKEN", "bad")), memory).runOnce()
        assertFalse(out.tokenRegistered); assertNull(memory.token); assertFalse(out.retry)
    }

    private fun report(mode: String = "DEVICE_OWNER") = JSONObject().put("managementMode", mode).put("adminActive", true).put("deviceSecure", true)
        .put("apiLevel", 34).put("observedAt", "2026-12-04T10:00:00Z")

    @Test fun theManagementStateIsReportedWhenItChangesOrEverySixHours() {
        val api = Api(); val memory = Memory(); var mode = "DEVICE_OWNER"
        fun run() = AgentSync(api, "dev-1", memory, { null }, { 0 }, { null }, { report(mode) }) { clock }.runOnce()
        assertTrue(run().managementReported)
        assertEquals(AgentSync.MANAGEMENT_PATH, api.sent.single().first)
        assertEquals("DEVICE_OWNER", api.sent.single().second.getJSONObject("report").getString("managementMode"))
        clock += 60_000
        assertFalse(run().managementReported) // unchanged, and only a new timestamp
        mode = "DEVICE_ADMIN"
        assertTrue(run().managementReported) // lost Device Owner: tell the server at once
        clock += AgentSync.MANAGEMENT_EVERY_MS
        assertTrue(run().managementReported) // keeps the server's 24-hour freshness window satisfied
        assertEquals(3, api.sent.size)
    }

    /** Found in the remote emulator test: after a key rotation the unchanged report was not re-sent, so the server (which binds the report to the
     *  key that signed it) refused Device Owner locks with DEVICE_OWNER_STATE_UNKNOWN for up to six hours. */
    @Test fun aKeyRotationSendsTheManagementReportAgainUnderTheNewKey() {
        val api = Api(); val memory = Memory()
        fun run(key: String) = AgentSync(api, "dev-1", memory, { null }, { 0 }, { null }, { report() }, key) { clock }.runOnce()
        assertTrue(run("key-1").managementReported)
        clock += 60_000
        assertFalse(run("key-1").managementReported) // same key, same answers: nothing new to tell
        assertTrue(run("key-2").managementReported)  // rotated: the server needs it signed by the new key
        assertEquals(2, api.sent.size)
    }

    @Test fun aRefusedManagementReportIsNotRememberedAndDoesNotStopCommands() {
        val memory = Memory(); val calls = mutableListOf<String>()
        val out = AgentSync(Api(fail = AgentApiException(503, null, "busy")), "dev-1", memory, { null }, { calls += "commands"; 0 }, { null }, { report() }) { clock }.runOnce()
        assertFalse(out.managementReported); assertNull(memory.management); assertTrue(out.retry)
        assertEquals(listOf("commands"), calls)
    }
}
