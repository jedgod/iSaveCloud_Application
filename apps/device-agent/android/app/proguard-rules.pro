# Keep the receiver and services the system instantiates by name.
-keep class com.isavecloud.agent.DeviceAdminReceiverImpl { *; }
-keep class com.isavecloud.agent.FcmCommandListenerService { *; }
-keep class com.isavecloud.agent.CommandExecutorService { *; }
