package com.isavecloud.patps
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.UserManager

/** Native policy primitive. Only a fully provisioned Device Owner may call this. */
class ManagedDevicePolicy(private val context:Context, private val admin:ComponentName) {
 private val dpm=context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
 fun isDeviceOwner()=dpm.isDeviceOwnerApp(context.packageName)
 fun applyPreventWipe():Map<String,Any>{
  check(isDeviceOwner()){"Device Owner enrollment required"}
  dpm.addUserRestriction(admin,UserManager.DISALLOW_FACTORY_RESET)
  if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.N)dpm.addUserRestriction(admin,UserManager.DISALLOW_ADD_USER)
  return mapOf("deviceOwner" to true,"factoryResetSettingsRestricted" to true,
   "addUserRestricted" to (Build.VERSION.SDK_INT>=Build.VERSION_CODES.N),
   "limitations" to listOf("Does not guarantee prevention of recovery-mode, bootloader, hardware or external reset paths"))
 }
 fun clearPreventWipe(){check(isDeviceOwner());dpm.clearUserRestriction(admin,UserManager.DISALLOW_FACTORY_RESET)}
}
