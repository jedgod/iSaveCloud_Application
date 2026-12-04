package com.isavecloud.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Runs on a real device or emulator against the real Android DevicePolicyManager. It checks what the agent claims for the state the device
 * is actually in. It does not provision Device Owner: the tests that need a fully managed device are in the physical-device test plan.
 */
@RunWith(AndroidJUnit4.class)
public class DeviceProtectionControllerInstrumentedTest {
    private final Context context = ApplicationProvider.getApplicationContext();

    @Test public void withoutAdminAuthorityTheAgentDoesNotLockAndSaysSo() throws Exception {
        DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(context, DeviceAdminReceiverImpl.class);
        if (dpm.isAdminActive(admin)) return; // this device is already provisioned: the next test covers that state

        DeviceProtectionController.LockResult result = new DeviceProtectionController(context).lockDevice();
        assertFalse("lockNow must not be attempted without admin authority", result.executed);
        assertEquals("ADMIN_NOT_ACTIVE", result.resultCode);
        assertFalse(result.evidence.getBoolean("adminActive"));
        assertFalse("no lock can be claimed", result.evidence.getBoolean("deviceLockedAfter"));
    }

    @Test public void evidenceDescribesTheRealManagementModeAndNeverOverstatesIt() throws Exception {
        DeviceProtectionController controller = new DeviceProtectionController(context);
        DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        String mode = controller.managementMode();
        assertEquals(dpm.isDeviceOwnerApp(context.getPackageName()), "DEVICE_OWNER".equals(mode));
        assertEquals(dpm.isProfileOwnerApp(context.getPackageName()), "PROFILE_OWNER".equals(mode));
        assertTrue(mode.equals("DEVICE_OWNER") || mode.equals("PROFILE_OWNER") || mode.equals("DEVICE_ADMIN"));
    }
}
