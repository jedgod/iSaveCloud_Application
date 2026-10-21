# Android format protection provisioning

A normal installation cannot become Device Owner silently. Use Android
Enterprise zero-touch, QR, NFC, or an approved EMM enrollment flow.

Development-only on a freshly reset eligible test device:

`adb shell dpm set-device-owner com.isavecloud.mobile/.deviceagent.admin.ISaveCloudDeviceAdminReceiver`

Production activation additionally requires an authenticated command channel,
signed acknowledgement, nonce, timestamp, and server verification.
