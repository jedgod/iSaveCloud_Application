# Apple supervised MDM integration

Requires supervised iPhone/iPad enrollment, an actual MDM server, APNs, authenticated MDM check-in and command response handling. Resolve the exact restriction key and availability from Apple's current MDM protocol documentation for each target OS version. Do not assume a generic app can enforce system-wide reset restrictions.

APNs push is a wake-up signal, not proof of command execution. Treat supervision/MDM removal as a security signal, revoke device trust and preserve cloud-side theft and backup records. Keep Activation Lock secrets out of application logs.
