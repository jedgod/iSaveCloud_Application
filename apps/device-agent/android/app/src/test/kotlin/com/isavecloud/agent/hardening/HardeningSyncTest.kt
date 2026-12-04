package com.isavecloud.agent.hardening

import com.isavecloud.agent.SignedAgentApi
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

class HardeningSyncTest {
    private val clock: Clock = Clock.fixed(Instant.parse("2026-12-03T12:00:00Z"), ZoneOffset.UTC)
    private val all = listOf("DISALLOW_FACTORY_RESET", "DISALLOW_SAFE_BOOT", "DISALLOW_ADD_USER", "DISALLOW_DEBUGGING_FEATURES")

    private class FakeAdmin(
        override val managementMode: String = "DEVICE_OWNER", override val apiLevel: Int = 33,
        val refuse: Set<String> = emptySet(), val ignore: Set<String> = emptySet(), val frpAccepts: Boolean = true,
    ) : RestrictionAdmin {
        val set = mutableSetOf<String>(); val calls = mutableListOf<String>(); var frpAccountsSet: List<String>? = null
        override fun add(name: String) { calls.add("add $name"); if (name in refuse) throw SecurityException("refused"); if (name !in ignore) set.add(name) }
        override fun clear(name: String) { calls.add("clear $name"); set.remove(name) }
        override fun readBack(name: String) = name in set
        override fun setFrp(accounts: List<String>) { calls.add("frp"); if (!frpAccepts) throw IllegalStateException("no"); frpAccountsSet = accounts }
        override fun frpReadBack(accounts: List<String>) = frpAccountsSet?.toSet() == accounts.toSet()
    }
    private class FakeApi(val policy: JSONObject) : SignedAgentApi {
        val sent = mutableListOf<Pair<String, JSONObject>>()
        override fun post(path: String, body: JSONObject): JSONObject { sent.add(path to body); return if (path.endsWith("/pull")) policy else JSONObject().put("verdict", JSONObject()) }
    }
    private fun policy(version: Int, apply: List<String>, remove: List<String> = emptyList(), frp: List<String> = emptyList()) =
        JSONObject().put("version", version).put("apply", JSONArray(apply)).put("remove", JSONArray(remove)).put("frpAccounts", JSONArray(frp)).put("managed", JSONArray(all))
    private fun reportOf(api: FakeApi) = api.sent.single { it.first.endsWith("/report") }.second.getJSONObject("report")

    @Test fun appliesThenReadsBackAndReportsAcceptedAndReadBackSeparately() {
        val admin = FakeAdmin(refuse = setOf("DISALLOW_ADD_USER"), ignore = setOf("DISALLOW_SAFE_BOOT"))
        val api = FakeApi(policy(3, listOf("DISALLOW_FACTORY_RESET", "DISALLOW_SAFE_BOOT", "DISALLOW_ADD_USER")))
        HardeningSync(api, admin, clock).syncOnce()
        val r = reportOf(api).getJSONObject("restrictions")
        assertEquals(true, r.getJSONObject("DISALLOW_FACTORY_RESET").getBoolean("accepted")); assertEquals(true, r.getJSONObject("DISALLOW_FACTORY_RESET").getBoolean("readBack"))
        // Android accepted the call but does not return the restriction as set: reported as accepted, NOT read back.
        assertEquals(true, r.getJSONObject("DISALLOW_SAFE_BOOT").getBoolean("accepted")); assertEquals(false, r.getJSONObject("DISALLOW_SAFE_BOOT").getBoolean("readBack"))
        assertEquals(false, r.getJSONObject("DISALLOW_ADD_USER").getBoolean("accepted"))
        assertEquals(3, reportOf(api).getInt("version")); assertEquals("DEVICE_OWNER", reportOf(api).getString("managementMode"))
        assertEquals("2026-12-03T12:00:00Z", reportOf(api).getString("observedAt"))
    }

    @Test fun aDeviceThatIsNotTheDeviceOwnerChangesNothingAndSaysSo() {
        val admin = FakeAdmin(managementMode = "DEVICE_ADMIN")
        val api = FakeApi(policy(1, listOf("DISALLOW_FACTORY_RESET")))
        HardeningSync(api, admin, clock).syncOnce()
        assertTrue(admin.calls.isEmpty())
        assertEquals("DEVICE_ADMIN", reportOf(api).getString("managementMode"))
        val r = reportOf(api).getJSONObject("restrictions").getJSONObject("DISALLOW_FACTORY_RESET")
        assertFalse(r.getBoolean("accepted")); assertFalse(r.getBoolean("readBack"))
    }

    @Test fun removalClearsOnlyWhatTheServerNamesAndOnlyManagedRestrictions() {
        val admin = FakeAdmin().apply { set.addAll(listOf("DISALLOW_SAFE_BOOT", "DISALLOW_CONFIG_WIFI")) }
        val api = FakeApi(policy(2, listOf("DISALLOW_FACTORY_RESET"), remove = listOf("DISALLOW_SAFE_BOOT", "DISALLOW_CONFIG_WIFI")))
        HardeningSync(api, admin, clock).syncOnce()
        assertEquals(listOf("add DISALLOW_FACTORY_RESET", "clear DISALLOW_SAFE_BOOT"), admin.calls) // DISALLOW_CONFIG_WIFI is not managed: never touched
        assertTrue("DISALLOW_CONFIG_WIFI" in admin.set)
        assertFalse(reportOf(api).getJSONObject("restrictions").getJSONObject("DISALLOW_SAFE_BOOT").getBoolean("readBack"))
    }

    @Test fun anUnknownRestrictionNameFromTheServerIsNeverApplied() {
        val admin = FakeAdmin()
        HardeningSync(FakeApi(policy(1, listOf("DISALLOW_WIPE_DATA", "DISALLOW_FACTORY_RESET"))), admin, clock).syncOnce()
        assertEquals(listOf("add DISALLOW_FACTORY_RESET"), admin.calls)
    }

    @Test fun factoryResetProtectionIsUnsupportedBelowAndroid11AndConfirmedOnlyByReadBack() {
        val old = FakeApi(policy(1, emptyList(), frp = listOf("acct1")))
        HardeningSync(old, FakeAdmin(apiLevel = 29), clock).syncOnce()
        assertEquals("unsupported", reportOf(old).getJSONObject("frp").getString("state"))

        val good = FakeApi(policy(1, emptyList(), frp = listOf("acct1")))
        HardeningSync(good, FakeAdmin(apiLevel = 33), clock).syncOnce()
        assertEquals("applied", reportOf(good).getJSONObject("frp").getString("state")); assertTrue(reportOf(good).getJSONObject("frp").getBoolean("readBack"))

        val refused = FakeApi(policy(1, emptyList(), frp = listOf("acct1")))
        HardeningSync(refused, FakeAdmin(frpAccepts = false), clock).syncOnce()
        assertEquals("failed", reportOf(refused).getJSONObject("frp").getString("state"))

        val none = FakeApi(policy(1, listOf("DISALLOW_FACTORY_RESET")))
        HardeningSync(none, FakeAdmin(), clock).syncOnce()
        assertEquals("not_configured", reportOf(none).getJSONObject("frp").getString("state"))
    }

    @Test fun syncIfChangedSkipsAnUnchangedPolicyWithoutReportingOrTouchingAndroid() {
        val admin = FakeAdmin(); val api = FakeApi(policy(4, listOf("DISALLOW_FACTORY_RESET")))
        assertEquals(null, HardeningSync(api, admin, clock).syncIfChanged(4))
        assertEquals(listOf("/api/v1/r7/agent/hardening/pull"), api.sent.map { it.first })
        assertTrue(admin.calls.isEmpty())
    }

    @Test fun syncIfChangedAppliesAndReportsANewVersion() {
        val admin = FakeAdmin(); val api = FakeApi(policy(5, listOf("DISALLOW_FACTORY_RESET")))
        assertEquals(5, HardeningSync(api, admin, clock).syncIfChanged(4)?.version)
        assertEquals(5, reportOf(api).getInt("version"))
        assertTrue("DISALLOW_FACTORY_RESET" in admin.set)
    }

    @Test fun syncIfChangedReChecksWhenNothingWasReportedYetButIgnoresAnEmptyPolicy() {
        assertEquals(2, HardeningSync(FakeApi(policy(2, listOf("DISALLOW_SAFE_BOOT"))), FakeAdmin(), clock).syncIfChanged(null)?.version)
        val api = FakeApi(policy(0, emptyList()))
        assertEquals(null, HardeningSync(api, FakeAdmin(), clock).syncIfChanged(null))
        assertFalse(api.sent.any { it.first.endsWith("/report") })
    }
}
