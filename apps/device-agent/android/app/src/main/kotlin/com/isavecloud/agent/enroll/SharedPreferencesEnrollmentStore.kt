package com.isavecloud.agent.enroll

import android.content.Context

/** App-private storage (backup disabled in the manifest). Holds only non-secret metadata; the private key lives in the Android Keystore. */
class SharedPreferencesEnrollmentStore(context: Context) : EnrollmentStore {
    private val prefs = context.applicationContext.getSharedPreferences("agent_enrollment", Context.MODE_PRIVATE)

    override fun load(): EnrolledState? {
        val keyId = prefs.getString("keyId", null) ?: return null
        return EnrolledState(
            deviceId = prefs.getString("deviceId", null) ?: return null,
            keyId = keyId,
            keyAlias = prefs.getString("keyAlias", null) ?: return null,
            enrolledAtEpochMs = prefs.getLong("enrolledAt", 0),
            securityLevel = prefs.getString("securityLevel", "UNKNOWN") ?: "UNKNOWN",
            strongBoxBacked = prefs.getBoolean("strongBox", false),
            baseUrl = prefs.getString("baseUrl", null) ?: return null,
        )
    }

    override fun save(state: EnrolledState) {
        // commit(), not apply(): the state must be on disk before the screen says "enrolled".
        check(prefs.edit().putString("keyId", state.keyId).putString("deviceId", state.deviceId).putString("keyAlias", state.keyAlias)
            .putLong("enrolledAt", state.enrolledAtEpochMs).putString("securityLevel", state.securityLevel).putBoolean("strongBox", state.strongBoxBacked)
            .putString("baseUrl", state.baseUrl).commit()) { "Could not save the enrollment state" }
    }

    override fun clear() { prefs.edit().clear().commit() }
}
