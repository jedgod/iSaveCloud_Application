package com.isavecloud.agent;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * A push message is only a hint that something may be waiting. It never carries, and this service never acts on, a command: commands are
 * pulled over the signed R7 API by DeviceCommandDispatcher, which is the only path that can lock the device.
 */
public class FcmCommandListenerService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        // Intentionally does nothing with message.getData(). Waking the poller is added with the signed transport.
    }
}
