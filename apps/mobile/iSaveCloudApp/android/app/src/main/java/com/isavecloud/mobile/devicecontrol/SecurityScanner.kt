package com.isavecloud.mobile.devicecontrol

import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * On-device integrity and risky-app review. It does NOT contain a malware-signature engine: it reports real, verifiable
 * signals (root, debugging, missing screen lock, stale security patch, sideloaded apps holding high-risk permissions,
 * unexpected device administrators and accessibility services). Android limits which packages an app can see unless it holds
 * QUERY_ALL_PACKAGES, so `packagesReviewed` states exactly how many were inspected.
 */
object SecurityScanner {
    private val ROOT_PATHS = listOf(
        "/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/su", "/su/bin/su", "/data/local/bin/su",
        "/data/local/xbin/su", "/system/app/Superuser.apk", "/system/bin/.ext/.su",
    )
    private val STORE_INSTALLERS = setOf("com.android.vending", "com.google.android.packageinstaller", "com.amazon.venezia", "com.sec.android.app.samsungapps")
    private val HIGH_RISK_PERMISSIONS = setOf(
        "android.permission.READ_SMS", "android.permission.RECEIVE_SMS", "android.permission.SEND_SMS",
        "android.permission.SYSTEM_ALERT_WINDOW", "android.permission.BIND_ACCESSIBILITY_SERVICE",
        "android.permission.BIND_DEVICE_ADMIN", "android.permission.REQUEST_INSTALL_PACKAGES",
    )

    private fun finding(list: WritableArray, id: String, severity: String, title: String, detail: String) {
        list.pushMap(Arguments.createMap().apply {
            putString("id", id); putString("severity", severity); putString("title", title); putString("detail", detail)
        })
    }

    private fun check(list: WritableArray, id: String, title: String, passed: Boolean) {
        list.pushMap(Arguments.createMap().apply { putString("id", id); putString("title", title); putBoolean("passed", passed) })
    }

    private fun installer(pm: PackageManager, packageName: String): String? = try {
        if (Build.VERSION.SDK_INT >= 30) pm.getInstallSourceInfo(packageName).installingPackageName
        else @Suppress("DEPRECATION") pm.getInstallerPackageName(packageName)
    } catch (_: Exception) { null }

    private fun securityPatchAgeDays(): Long? {
        val patch = if (Build.VERSION.SDK_INT >= 23) Build.VERSION.SECURITY_PATCH else return null
        return try {
            val format = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            val date = format.parse(patch) ?: return null
            (Date().time - date.time) / 86_400_000L
        } catch (_: Exception) { null }
    }

    fun run(context: Context, mode: String): WritableMap {
        val findings = Arguments.createArray()
        val checks = Arguments.createArray()
        val pm = context.packageManager

        // Root
        val rooted = ROOT_PATHS.any { File(it).exists() } || (Build.TAGS?.contains("test-keys") == true)
        check(checks, "root", "Device is not rooted", !rooted)
        if (rooted) finding(findings, "root", "HIGH", "Device appears to be rooted", "Root access lets any app bypass Android's security protections.")

        // Screen lock
        val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        val locked = keyguard.isDeviceSecure
        check(checks, "screen-lock", "Screen lock is set", locked)
        if (!locked) finding(findings, "screen-lock", "HIGH", "No screen lock is set", "Anyone who picks up the phone can open it.")

        // USB debugging / developer options
        val adb = try { Settings.Global.getInt(context.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1 } catch (_: Exception) { false }
        check(checks, "adb", "USB debugging is off", !adb)
        if (adb) finding(findings, "adb", "MEDIUM", "USB debugging is on", "A connected computer can read data and install apps without unlocking the phone.")

        // Security patch age
        val age = securityPatchAgeDays()
        if (age != null) {
            check(checks, "patch", "Security patch is recent", age <= 180)
            if (age > 365) finding(findings, "patch", "HIGH", "Security patch is over a year old", "Android security patch level is ${Build.VERSION.SECURITY_PATCH}; known vulnerabilities may be unpatched.")
            else if (age > 180) finding(findings, "patch", "MEDIUM", "Security patch is over six months old", "Android security patch level is ${Build.VERSION.SECURITY_PATCH}.")
        }

        // Device administrators other than iSaveCloud
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val otherAdmins = (dpm.activeAdmins ?: emptyList()).map { it.packageName }.filter { it != context.packageName }
        check(checks, "device-admins", "No unexpected device administrators", otherAdmins.isEmpty())
        if (otherAdmins.isNotEmpty()) finding(findings, "device-admins", "MEDIUM", "Other apps are device administrators", otherAdmins.take(5).joinToString(", "))

        // Packages: sideloaded + high-risk permissions
        var reviewed = 0
        val sideloaded = mutableListOf<String>()
        val risky = mutableListOf<String>()
        val packages = try {
            if (Build.VERSION.SDK_INT >= 33) pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()))
            else @Suppress("DEPRECATION") pm.getInstalledPackages(PackageManager.GET_PERMISSIONS)
        } catch (_: Exception) { emptyList() }
        for (info in packages) {
            val app = info.applicationInfo ?: continue
            if (app.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0) continue
            if (info.packageName == context.packageName) continue
            reviewed++
            val fromStore = installer(pm, info.packageName) in STORE_INSTALLERS
            if (fromStore) continue
            val label = try { pm.getApplicationLabel(app).toString() } catch (_: Exception) { info.packageName }
            sideloaded.add(label)
            val held = (info.requestedPermissions ?: emptyArray()).filter { it in HIGH_RISK_PERMISSIONS }
            if (held.isNotEmpty()) risky.add("$label (${held.joinToString(", ") { it.substringAfterLast('.') }})")
        }
        check(checks, "sideloaded", "No apps installed outside an app store", sideloaded.isEmpty())
        if (risky.isNotEmpty()) finding(findings, "risky-apps", "HIGH", "Sideloaded apps hold high-risk permissions", risky.take(5).joinToString("; "))
        if (sideloaded.isNotEmpty()) finding(findings, "sideloaded", "LOW", "${sideloaded.size} app(s) installed outside an app store", sideloaded.take(8).joinToString(", "))

        // Accessibility services (a common malware capability)
        val enabledServices = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
        val servicePackages = enabledServices.split(':').filter { it.isNotBlank() }.map { it.substringBefore('/') }.distinct()
        val unknownServices = servicePackages.filter { name ->
            try { installer(pm, name) !in STORE_INSTALLERS && (pm.getApplicationInfo(name, 0).flags and ApplicationInfo.FLAG_SYSTEM) == 0 } catch (_: Exception) { false }
        }
        check(checks, "accessibility", "No unverified accessibility services", unknownServices.isEmpty())
        if (unknownServices.isNotEmpty()) finding(findings, "accessibility", "HIGH", "Accessibility service from an unverified source", unknownServices.take(5).joinToString(", "))

        return Arguments.createMap().apply {
            putString("engine", "device-integrity-scan")
            putString("scanMode", mode)
            putString("platform", "android")
            putString("scannedAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date()))
            putInt("packagesReviewed", reviewed)
            putArray("checks", checks)
            putArray("findings", findings)
        }
    }
}
