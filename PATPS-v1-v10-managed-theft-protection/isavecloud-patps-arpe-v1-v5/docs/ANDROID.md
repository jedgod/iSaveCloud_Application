# Android Device Owner integration

The Kotlin component is for an existing, legitimately provisioned Android Enterprise Device Policy Controller (DPC) whose DeviceAdminReceiver is active as Device Owner. An ordinary app cannot grant itself Device Owner after normal setup.

DevicePolicyManager restrictions vary by Android version/OEM. Test each supported model and reset path. Do not claim prevention of recovery, bootloader, hardware or other unsupported reset paths.
