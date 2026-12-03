package com.isavecloud.agent.hardening

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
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

    /**
     * DISALLOW_DEBUGGING_FEATURES makes Android switch USB debugging off. On the emulator that took the adb connection down in the middle of a run (verified),
     * so the test run could not report or clean up. It is therefore only exercised when asked for with
     * -Pandroid.testInstrumentationRunnerArguments.allowDebuggingRestriction=true, on a disposable device you can reset. Its key mapping is always checked.
     */
    private val includeDebugging = InstrumentationRegistry.getArguments().getString("allowDebuggingRestriction") == "true"
    private val names = DevicePolicyHardeningAdmin.KEYS.keys.filter { includeDebugging || it != "DISALLOW_DEBUGGING_FEATURES" }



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

    /** Each of the four restrictions on its own: the real Android key is the one Android documents, it is read back as set, nothing else changes, and it is removed. */
    @Test fun eachRestrictionAloneIsSetReadBackAndRemoved() {
        assumeTrue("the app is not the Device Owner on this device", admin.managementMode == "DEVICE_OWNER")
        val expectedKeys = mapOf(
            "DISALLOW_FACTORY_RESET" to "no_factory_reset", "DISALLOW_SAFE_BOOT" to "no_safe_boot",
            "DISALLOW_ADD_USER" to "no_add_user", "DISALLOW_DEBUGGING_FEATURES" to "no_debugging_features",
        )
        assertEquals(expectedKeys, DevicePolicyHardeningAdmin.KEYS)
        val all = names
        try {
            for (name in all) {
                admin.add(name)
                assertTrue("$name should read back as set", admin.readBack(name))
                for (other in all - name) assertFalse("setting $name must not set $other", admin.readBack(other))
                admin.clear(name)
                assertFalse("$name should read back as removed", admin.readBack(name))
            }
        } finally { all.forEach { runCatching { admin.clear(it) } } }
    }

    /** All four together, then one changed (removed) while the others stay. */
    @Test fun allRestrictionsTogetherThenOneChanged() {
        assumeTrue("the app is not the Device Owner on this device", admin.managementMode == "DEVICE_OWNER")
        val all = names
        try {
            all.forEach { admin.add(it) }
            all.forEach { assertTrue("$it should read back as set", admin.readBack(it)) }
            admin.clear("DISALLOW_SAFE_BOOT")
            assertFalse(admin.readBack("DISALLOW_SAFE_BOOT"))
            (all - "DISALLOW_SAFE_BOOT").forEach { assertTrue("$it must be untouched", admin.readBack(it)) }
        } finally { all.forEach { runCatching { admin.clear(it) } } }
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
