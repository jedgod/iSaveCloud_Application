package com.isavecloud.agent.hardening

import android.app.admin.DevicePolicyManager
import android.app.admin.FactoryResetProtectionPolicy
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.UserManager
import com.isavecloud.agent.DeviceAdminReceiverImpl

/** The real Android implementation. Every call needs this app to be the Device Owner; otherwise Android throws and the sync reports it. */
class DevicePolicyHardeningAdmin(context: Context) : RestrictionAdmin {
    private val app = context.applicationContext
    private val dpm = app.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val users = app.getSystemService(Context.USER_SERVICE) as UserManager
    private val admin = ComponentName(app, DeviceAdminReceiverImpl::class.java)

    override val managementMode: String
        get() = if (dpm.isDeviceOwnerApp(app.packageName)) "DEVICE_OWNER" else if (dpm.isProfileOwnerApp(app.packageName)) "PROFILE_OWNER" else "DEVICE_ADMIN"
    override val apiLevel: Int get() = Build.VERSION.SDK_INT

    /** The server's names are ours; Android's keys are its own strings (for example "no_factory_reset"). An unmapped name is refused, never passed through. */
    private fun key(name: String): String = KEYS[name] ?: throw IllegalArgumentException("Unsupported restriction")

    override fun add(name: String) = dpm.addUserRestriction(admin, key(name))
    override fun clear(name: String) = dpm.clearUserRestriction(admin, key(name))

    /** Both views must agree: what this admin has set, and what Android now enforces for the user. */
    override fun readBack(name: String): Boolean = adminHasSet(name) && users.hasUserRestriction(key(name))

    /** What this admin has set (kept separate so a test can show which view disagrees). */
    fun adminHasSet(name: String): Boolean = dpm.getUserRestrictions(admin).getBoolean(key(name), false)
    fun androidEnforces(name: String): Boolean = users.hasUserRestriction(key(name))

    override fun setFrp(accounts: List<String>) {
        check(Build.VERSION.SDK_INT >= 30) { "Factory Reset Protection policy needs Android 11" }
        dpm.setFactoryResetProtectionPolicy(admin, FactoryResetProtectionPolicy.Builder().setFactoryResetProtectionAccounts(accounts).setFactoryResetProtectionEnabled(true).build())
    }

    override fun frpReadBack(accounts: List<String>): Boolean {
        if (Build.VERSION.SDK_INT < 30) return false
        val policy = dpm.getFactoryResetProtectionPolicy(admin) ?: return false
        return policy.isFactoryResetProtectionEnabled && policy.factoryResetProtectionAccounts.toSet() == accounts.toSet()
    }

    companion object {
        val KEYS: Map<String, String> = mapOf(
            "DISALLOW_FACTORY_RESET" to UserManager.DISALLOW_FACTORY_RESET,
            "DISALLOW_SAFE_BOOT" to UserManager.DISALLOW_SAFE_BOOT,
            "DISALLOW_ADD_USER" to UserManager.DISALLOW_ADD_USER,
            "DISALLOW_DEBUGGING_FEATURES" to UserManager.DISALLOW_DEBUGGING_FEATURES,
        )
    }
}
