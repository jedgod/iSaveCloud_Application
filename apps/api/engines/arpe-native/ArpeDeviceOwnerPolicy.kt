package com.isavecloud.arpe

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.UserManager

/** Policy helper for an already provisioned, legitimate Android Enterprise Device Owner DPC. */
class ArpeDeviceOwnerPolicy(private val context: Context, private val admin: ComponentName) {
    private val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun applySupportedFactoryResetRestriction(): Result {
        if (!dpm.isDeviceOwnerApp(context.packageName)) return Result(false, "DEVICE_OWNER_REQUIRED")
        return try {
            dpm.addUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
            verifyFactoryResetRestriction()
        } catch (_: SecurityException) {
            Result(false, "POLICY_NOT_AUTHORIZED")
        } catch (_: UnsupportedOperationException) {
            Result(false, "POLICY_UNSUPPORTED")
        }
    }

    fun verifyFactoryResetRestriction(): Result {
        if (!dpm.isDeviceOwnerApp(context.packageName)) return Result(false, "DEVICE_OWNER_REQUIRED")
        val active = dpm.getUserRestrictions(admin).getBoolean(UserManager.DISALLOW_FACTORY_RESET, false)
        return Result(active, if (active) "RESTRICTION_CONFIRMED" else "RESTRICTION_NOT_ACTIVE")
    }

    data class Result(val applied: Boolean, val status: String)
}
