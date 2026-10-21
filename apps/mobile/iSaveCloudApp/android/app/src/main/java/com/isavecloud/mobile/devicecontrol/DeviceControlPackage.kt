package com.isavecloud.mobile.devicecontrol
import com.facebook.react.ReactPackage;import com.facebook.react.bridge.*;import com.facebook.react.uimanager.ViewManager
class DeviceControlPackage:ReactPackage{override fun createNativeModules(c:ReactApplicationContext):List<NativeModule> = listOf(DeviceControlModule(c));override fun createViewManagers(c:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()}
