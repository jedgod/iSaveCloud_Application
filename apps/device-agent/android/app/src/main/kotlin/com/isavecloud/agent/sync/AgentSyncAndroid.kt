package com.isavecloud.agent.sync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.isavecloud.agent.DeviceCommandDispatcher
import com.isavecloud.agent.DeviceProtectionController
import com.isavecloud.agent.SharedPreferencesCommandJournal
import com.isavecloud.agent.enroll.SharedPreferencesEnrollmentStore
import com.isavecloud.agent.hardening.DevicePolicyHardeningAdmin
import com.isavecloud.agent.hardening.HardeningSync
import com.isavecloud.agent.r6.KeystoreDeviceKey
import com.isavecloud.agent.r6.R6RequestSigner
import com.isavecloud.agent.r6.R6SignedAgentApi
import com.isavecloud.agent.r6.UrlConnectionTransport
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

private const val TAG = "AgentSync"

class SharedPreferencesAgentSyncMemory(context: Context) : AgentSyncMemory {
    private val prefs = context.applicationContext.getSharedPreferences("agent_sync", Context.MODE_PRIVATE)
    override fun registeredToken(): Pair<String, Long>? = prefs.getString("tokenHash", null)?.let { it to prefs.getLong("tokenAt", 0) }
    override fun rememberToken(hash: String, atMs: Long) { prefs.edit().putString("tokenHash", hash).putLong("tokenAt", atMs).apply() }
    override fun reportedHardening(): Pair<Int, Long>? = if (prefs.contains("hardeningVersion")) prefs.getInt("hardeningVersion", 0) to prefs.getLong("hardeningAt", 0) else null
    override fun rememberHardening(version: Int, atMs: Long) { prefs.edit().putInt("hardeningVersion", version).putLong("hardeningAt", atMs).apply() }
    override fun reportedManagement(): Pair<String, Long>? = prefs.getString("managementHash", null)?.let { it to prefs.getLong("managementAt", 0) }
    override fun rememberManagement(hash: String, atMs: Long) { prefs.edit().putString("managementHash", hash).putLong("managementAt", atMs).apply() }
}

object AgentSyncRunner {
    private val running = ReentrantLock()

    /** The device's current Firebase token, or null when Firebase is not configured in this build (no google-services.json) or not reachable. */
    private fun firebaseToken(): String? = try {
        Tasks.await(FirebaseMessaging.getInstance().token, 10, TimeUnit.SECONDS)
    } catch (e: Exception) {
        null
    }

    /** Builds the sync for the enrolled device, or null when this device is not enrolled (then there is nothing to do). */
    fun create(context: Context): AgentSync? {
        val app = context.applicationContext
        val state = SharedPreferencesEnrollmentStore(app).load() ?: return null
        val signer = R6RequestSigner(state.keyId, state.deviceId, KeystoreDeviceKey(app).signingKey(state.keyAlias))
        val api = R6SignedAgentApi(state.baseUrl, signer, UrlConnectionTransport())
        val protection = DeviceProtectionController(app)
        val dispatcher = DeviceCommandDispatcher(SharedPreferencesCommandJournal(app), api, protection)
        val hardening = HardeningSync(api, DevicePolicyHardeningAdmin(app))
        return AgentSync(api, state.deviceId, SharedPreferencesAgentSyncMemory(app), ::firebaseToken, dispatcher::pollOnce,
            { last -> hardening.syncIfChanged(last)?.version }, { runCatching { protection.managementReport() }.getOrNull() }, state.keyId)
    }

    /**
     * Runs one check-in unless one is already running in this process. Returns null when it did not run (busy or not enrolled). A run that finds the lock
     * taken asks for another run afterwards, so work that arrived during the current run is not missed.
     */
    fun runNow(context: Context, reason: String): AgentSync.Outcome? {
        if (!running.tryLock()) {
            AgentSyncScheduler.syncSoon(context, reason)
            return null
        }
        try {
            val sync = try { create(context) } catch (e: Exception) { Log.w(TAG, "cannot start ($reason): ${e.javaClass.simpleName}"); null } ?: return null
            val outcome = sync.runOnce()
            Log.i(TAG, "check-in ($reason): commands=${outcome.commandsHandled} hardening=${outcome.hardeningReported} token=${outcome.tokenRegistered} failures=${outcome.failures}")
            return outcome
        } finally {
            running.unlock()
        }
    }
}

/** WorkManager job: the periodic reconciliation and the on-demand run. WorkManager keeps both across restarts and app updates. */
class AgentSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val reason = inputData.getString("reason") ?: "PERIODIC"
        val outcome = AgentSyncRunner.runNow(applicationContext, reason) ?: return Result.success()
        return if (outcome.retry && runAttemptCount < MAX_ATTEMPTS) Result.retry() else Result.success()
    }

    companion object { const val MAX_ATTEMPTS = 5 }
}

object AgentSyncScheduler {
    private const val PERIODIC = "isc-agent-sync"
    private const val SOON = "isc-agent-sync-now"
    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    /** The safety net: a check-in roughly every 15 minutes (Android's minimum; the exact time is up to Android). Safe to call repeatedly. */
    fun ensurePeriodic(context: Context) {
        val request = PeriodicWorkRequestBuilder<AgentSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(online)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    /** One check-in as soon as the network allows. Queued after a run in progress (never cancels one), so a lock that is being handled completes. */
    fun syncSoon(context: Context, reason: String) {
        val request = OneTimeWorkRequestBuilder<AgentSyncWorker>()
            .setConstraints(online)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .setInputData(workDataOf("reason" to reason.take(40)))
            .build()
        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(SOON, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }
}

/** After a restart or an app update: schedule the periodic check-in and check in now (a thief restarting the phone should not delay a waiting lock). */
class AgentBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (SharedPreferencesEnrollmentStore(context).load() == null) return
        AgentSyncScheduler.ensurePeriodic(context)
        AgentSyncScheduler.syncSoon(context, if (intent.action == Intent.ACTION_BOOT_COMPLETED) "BOOT" else "UPDATED")
    }
}
