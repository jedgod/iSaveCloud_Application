package com.isavecloud.mobile.deviceagent.admin
import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
class ISaveCloudDeviceAdminReceiver:DeviceAdminReceiver(){override fun onEnabled(context:Context,intent:Intent){Log.i("ISaveCloudDPC","Device administration enabled")};override fun onDisabled(context:Context,intent:Intent){Log.w("ISaveCloudDPC","Device administration disabled")}}
