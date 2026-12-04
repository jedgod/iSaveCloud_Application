package com.isavecloud.agent;

/** Something that can ask Android to lock the device and report what happened. The real one is DeviceProtectionController. */
public interface LockExecutor {
    DeviceProtectionController.LockResult lockDevice();
}
