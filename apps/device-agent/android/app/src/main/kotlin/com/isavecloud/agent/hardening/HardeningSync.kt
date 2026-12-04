package com.isavecloud.agent.hardening

import com.isavecloud.agent.SignedAgentApi
import org.json.JSONArray
import org.json.JSONObject
import java.time.Clock

/** What Android lets the agent do. The real one is [DevicePolicyHardeningAdmin]; tests use a fake. */
interface RestrictionAdmin {
    val managementMode: String
    val apiLevel: Int
    /** Asks Android to set the restriction. Throws if Android refuses. */
    fun add(name: String)
    fun clear(name: String)
    /** Reads the restriction back from Android itself, independently of the call that set it. */
    fun readBack(name: String): Boolean
    /** Factory Reset Protection (Android 11+). Throws if refused. */
    fun setFrp(accounts: List<String>)
    /** Whether Android returns exactly these accounts as the active Factory Reset Protection policy. */
    fun frpReadBack(accounts: List<String>): Boolean
}

/**
 * Anti-theft hardening. Pulls the owner's policy over the signed device-only route, applies it only when this app is the Device Owner, reads every
 * restriction back from Android, and reports what happened. It reports "accepted" (Android did not refuse) and "readBack" (Android returned it as set)
 * separately: the server never treats acceptance as protection. It never wipes the device, never resets or reads the owner's PIN, and cannot stop a
 * recovery-mode erase; Factory Reset Protection only makes reuse after an erase harder.
 */
class HardeningSync(private val api: SignedAgentApi, private val admin: RestrictionAdmin, private val clock: Clock = Clock.systemUTC()) {
    data class Outcome(val version: Int, val restrictions: Map<String, Pair<Boolean, Boolean>>, val frpState: String, val verdict: JSONObject)

    fun syncOnce(): Outcome = apply(pull())

    /**
     * For the background sync: pulls the policy, and applies and reports it only when its version is not [lastReported]. Returns null when there was
     * nothing new (or no policy at all), so an unchanged policy does not add a report to the audit trail on every run. Pass null to re-check anyway.
     */
    fun syncIfChanged(lastReported: Int?): Outcome? {
        val policy = pull()
        val version = policy.getInt("version")
        return if (version == 0 || version == lastReported) null else apply(policy)
    }

    private fun pull(): JSONObject = api.post("/api/v1/r7/agent/hardening/pull", JSONObject())

    private fun apply(policy: JSONObject): Outcome {
        val version = policy.getInt("version")
        val apply = strings(policy.optJSONArray("apply"))
        val remove = strings(policy.optJSONArray("remove"))
        val frpAccounts = strings(policy.optJSONArray("frpAccounts"))
        val managed = strings(policy.optJSONArray("managed")).toSet()
        val isOwner = admin.managementMode == "DEVICE_OWNER"

        val results = linkedMapOf<String, Pair<Boolean, Boolean>>()
        // Only restrictions the server names as managed are ever touched; anything else the device owner set stays as it is.
        for (name in (apply + remove).filter { it in managed }) {
            val set = name in apply
            val accepted = isOwner && runCatching { if (set) admin.add(name) else admin.clear(name) }.isSuccess
            val readBack = isOwner && runCatching { admin.readBack(name) }.getOrDefault(false)
            results[name] = accepted to readBack
        }

        val frp = when {
            frpAccounts.isEmpty() -> "not_configured" to false
            admin.apiLevel < 30 -> "unsupported" to false
            !isOwner -> "failed" to false
            runCatching { admin.setFrp(frpAccounts) }.isFailure -> "failed" to false
            else -> "applied" to runCatching { admin.frpReadBack(frpAccounts) }.getOrDefault(false)
        }

        val restrictions = JSONObject()
        results.forEach { (name, r) -> restrictions.put(name, JSONObject().put("accepted", r.first).put("readBack", r.second)) }
        val report = JSONObject()
            .put("version", version).put("managementMode", admin.managementMode).put("apiLevel", admin.apiLevel)
            .put("restrictions", restrictions).put("frp", JSONObject().put("state", frp.first).put("readBack", frp.second))
            .put("observedAt", clock.instant().toString())
        val answer = api.post("/api/v1/r7/agent/hardening/report", JSONObject().put("report", report))
        return Outcome(version, results, frp.first, answer.optJSONObject("verdict") ?: JSONObject())
    }

    private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).map { a!!.getString(it) }
}
