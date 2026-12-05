package com.isavecloud.agent;

import android.app.KeyguardManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.SystemClock;

import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;

/**
 * Locks the device with Android's own lock operation, DevicePolicyManager.lockNow(). This is not an overlay or an app screen.
 *
 * lockNow() returns nothing, so success cannot be assumed. After calling it the controller reads what Android reports and returns that as
 * evidence. The server judges the evidence; the agent never declares the lock "verified" itself.
 *
 * Without a secure lock credential (PIN, pattern or password) Android only turns the screen off, which is why deviceSecure is reported.
 * A work-profile-only owner (PROFILE_OWNER) can lock only the work profile, which is reported as such.
 */
public class DeviceProtectionController implements LockExecutor {
    public static final String METHOD = "DevicePolicyManager.lockNow";
    private static final long SETTLE_TIMEOUT_MS = 10_000; // slow or busy devices can take several seconds to show the keyguard; the loop ends as soon as Android reports the lock
    private static final long SETTLE_POLL_MS = 100;

    /** What happened. executed means lockNow() was called without Android refusing; it does not mean the device is locked. */
    public static final class LockResult {
        public final boolean executed;
        public final String resultCode;
        public final JSONObject evidence;

        public LockResult(boolean executed, String resultCode, JSONObject evidence) {
            this.executed = executed;
            this.resultCode = resultCode;
            this.evidence = evidence;
        }
    }

    private final Context context;
    private final DevicePolicyManager dpm;
    private final KeyguardManager keyguard;
    private final ComponentName admin;

    public DeviceProtectionController(Context context) {
        this.context = context.getApplicationContext();
        this.dpm = (DevicePolicyManager) this.context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        this.keyguard = (KeyguardManager) this.context.getSystemService(Context.KEYGUARD_SERVICE);
        this.admin = new ComponentName(this.context, DeviceAdminReceiverImpl.class);
    }

    String managementMode() {
        if (dpm.isDeviceOwnerApp(context.getPackageName())) return "DEVICE_OWNER";
        if (dpm.isProfileOwnerApp(context.getPackageName())) return "PROFILE_OWNER";
        return "DEVICE_ADMIN";
    }

    /**
     * What Android reports about this agent's authority right now, for the signed management-state report (POST /agent/management-state). The server
     * queues an ANDROID_DEVICE_OWNER_LOCK only after a fresh report saying DEVICE_OWNER with the admin active. Nothing here changes any setting.
     */
    public JSONObject managementReport() {
        try {
            boolean adminActive = dpm != null && dpm.isAdminActive(admin);
            return new JSONObject()
                .put("managementMode", dpm == null ? "NONE" : adminActive || dpm.isDeviceOwnerApp(context.getPackageName()) ? managementMode() : "NONE")
                .put("adminActive", adminActive)
                .put("deviceSecure", keyguard.isDeviceSecure())
                .put("apiLevel", android.os.Build.VERSION.SDK_INT)
                .put("observedAt", Instant.now().toString());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @Override
    public LockResult lockDevice() {
        boolean adminActive = dpm != null && dpm.isAdminActive(admin);
        // Never call lockNow() without the admin authority, and never report a lock that was not requested from Android.
        if (!adminActive) return new LockResult(false, "ADMIN_NOT_ACTIVE", buildEvidence(false, false));
        try {
            dpm.lockNow();
        } catch (SecurityException refused) {
            return new LockResult(false, "ANDROID_REFUSED_LOCK", buildEvidence(true, false));
        }
        // Android locks asynchronously: wait for it to report the locked state instead of trusting the call.
        boolean locked = awaitLocked(keyguard::isDeviceLocked, SystemClock::elapsedRealtime, SystemClock::sleep, SETTLE_TIMEOUT_MS, SETTLE_POLL_MS);
        return new LockResult(true, null, buildEvidence(true, locked));
    }

    /**
     * Polls Android's own lock report until it says locked or the timeout passes. Returns only what Android reported: a timeout is "not locked",
     * never assumed locked. Ends as soon as the lock is reported, so a fast device does not wait. One last check runs at the deadline.
     */
    static boolean awaitLocked(java.util.function.BooleanSupplier isLocked, java.util.function.LongSupplier now,
                               java.util.function.LongConsumer sleep, long timeoutMs, long pollMs) {
        long deadline = now.getAsLong() + timeoutMs;
        while (now.getAsLong() < deadline) {
            if (isLocked.getAsBoolean()) return true;
            sleep.accept(pollMs);
        }
        return isLocked.getAsBoolean();
    }

    private JSONObject buildEvidence(boolean adminActive, boolean lockedAfter) {
        try {
            return new JSONObject()
                .put("method", METHOD)
                .put("managementMode", managementMode())
                .put("adminActive", adminActive)
                .put("deviceSecure", keyguard.isDeviceSecure())
                .put("deviceLockedAfter", lockedAfter)
                .put("observedAt", Instant.now().toString());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
