package com.isavecloud.agent;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

public class CommandExecutorService extends Service {
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /**
     * Kept for older callers. It no longer calls lockNow() itself: every lock goes through DeviceProtectionController, which checks the
     * admin authority and returns evidence of what Android reported. Commands must arrive through DeviceCommandDispatcher (signed R7 pull),
     * not from an unsigned push message.
     */
    public DeviceProtectionController.LockResult executeRemoteLock() {
        return new DeviceProtectionController(this).lockDevice();
    }
}
