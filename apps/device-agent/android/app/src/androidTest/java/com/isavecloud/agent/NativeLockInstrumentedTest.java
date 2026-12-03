package com.isavecloud.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.KeyguardManager;
import android.content.Context;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Native lock on the selected device. Skipped (never passed) unless the app is the Device Owner AND a secure screen-lock credential exists, because
 * without both lockNow() proves nothing. It writes what the agent would report to files/lock-evidence.json so the host-side harness
 * (certification/certify-native-lock.cjs) can check the OS state independently. It never touches the credential.
 */
@RunWith(AndroidJUnit4.class)
public class NativeLockInstrumentedTest {
    private final Context context = ApplicationProvider.getApplicationContext();

    @Test public void locksWithDeviceOwnerAuthorityAndASecureCredential() throws Exception {
        DeviceProtectionController controller = new DeviceProtectionController(context);
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        assumeTrue("the app is not the Device Owner on this device", "DEVICE_OWNER".equals(controller.managementMode()));
        assumeTrue("this device has no secure lock credential", keyguard.isDeviceSecure());
        assumeTrue("start unlocked so the transition is observable", !keyguard.isDeviceLocked());

        DeviceProtectionController.LockResult result = controller.lockDevice();

        File out = new File(context.getFilesDir(), "lock-evidence.json");
        try (FileOutputStream stream = new FileOutputStream(out)) { stream.write(result.evidence.toString().getBytes(StandardCharsets.UTF_8)); }
        assertTrue("lockNow() was not attempted or Android refused: " + result.resultCode, result.executed);
        assertEquals("DEVICE_OWNER", result.evidence.getString("managementMode"));
        assertTrue(result.evidence.getBoolean("adminActive"));
        assertTrue("the credential must still be in place", result.evidence.getBoolean("deviceSecure"));
        assertTrue("Android must report the device locked", result.evidence.getBoolean("deviceLockedAfter"));
    }
}
