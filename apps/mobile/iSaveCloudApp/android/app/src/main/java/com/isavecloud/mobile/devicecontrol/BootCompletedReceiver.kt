package com.isavecloud.mobile.devicecontrol
import android.content.*
class BootCompletedReceiver:BroadcastReceiver(){override fun onReceive(c:Context,i:Intent){if(i.action==Intent.ACTION_BOOT_COMPLETED&&c.getSharedPreferences("isavecloud_lost_mode",Context.MODE_PRIVATE).getBoolean("enabled",false))c.startActivity(Intent(c,LostModeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))}}
