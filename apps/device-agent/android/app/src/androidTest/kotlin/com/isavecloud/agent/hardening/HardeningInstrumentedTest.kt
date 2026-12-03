package com.isavecloud.agent.hardening

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Real Android on the selected device. Needs this app to be the Device Owner (set with `adb -s <serial> shell dpm set-device-owner
 * com.isavecloud.agent/.DeviceAdminReceiverImpl` on a device with no accounts); otherwise the tests are skipped, never passed.
 * Restrictions are cleared afterwards. DISALLOW_DEBUGGING_FEATURES is deliberately not exercised here: on a physical phone it would
 * stop the next USB debugging session.
 */
@RunWith(AndroidJUnit4::class)
class HardeningInstrumentedTest {
    private val admin = DevicePolicyHardeningAdmin(ApplicationProvider.getApplicationContext())
    @After fun restore() { if (admin.managementMode == "DEVICE_OWNER") names.forEach { runCatching { admin.clear(it) } } }

    private val names = listOf("DISALLOW_FACTORY_RESET", "DISALLOW_SAFE_BOOT", "DISALLOW_ADD_USER")



    @Test fun restrictionsAreSetReadBackFromAndroidAndRemoved() {
        assumeTrue("the app is not the Device Owner on this device", admin.managementMode == "DEVICE_OWNER")
        names.forEach { assertFalse("$it should start unset", admin.readBack(it)) }
        names.forEach { admin.add(it) }
        println("HARDENING-DIAG " + names.joinToString { n -> "$n admin=${admin.adminHasSet(n)} enforced=${admin.androidEnforces(n)}" })
        val views = names.joinToString { n -> "$n admin=${admin.adminHasSet(n)} enforced=${admin.androidEnforces(n)}" }
        names.forEach { assertTrue("Android should return $it as set: $views", admin.readBack(it)) }
        names.forEach { admin.clear(it) }
        names.forEach { assertFalse("Android should return $it as removed", admin.readBack(it)) }
    }

    @Test fun aNameThatIsNotOneOfOursIsRefusedAndNeverPassedToAndroid() {
        try { admin.add("no_wipe_everything"); throw AssertionError("should be refused") } catch (e: IllegalArgumentException) { /* expected */ }
        try { admin.add("DISALLOW_WIPE_DATA"); throw AssertionError("should be refused") } catch (e: IllegalArgumentException) { /* expected */ }
    }

    @Test fun withoutDeviceOwnerAndroidRefusesAndNothingIsReadBackAsSet() {
        assumeTrue("this device is managed by the app", admin.managementMode != "DEVICE_OWNER")
        try { admin.add("DISALLOW_FACTORY_RESET"); throw AssertionError("Android should refuse") } catch (e: SecurityException) { /* expected */ }
        assertFalse(runCatching { admin.readBack("DISALLOW_FACTORY_RESET") }.getOrDefault(false))
    }
}
