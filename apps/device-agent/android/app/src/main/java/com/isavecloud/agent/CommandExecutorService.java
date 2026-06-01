package com.isavecloud.agent;

import android.app.Service;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.IBinder;

public class CommandExecutorService extends Service {
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    public void executeRemoteLock() {
        DevicePolicyManager dpm = (DevicePolicyManager) getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(this, DeviceAdminReceiverImpl.class);
        if (dpm != null && dpm.isAdminActive(admin)) {
            dpm.lockNow();
        }
    }
}
