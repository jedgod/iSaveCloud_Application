package com.isavecloud.agent;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class FcmCommandListenerService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        String command = message.getData().get("command");
        if ("REMOTE_LOCK".equals(command)) {
            // Delegate to command executor and then report status to backend.
        }
        if ("LOST_MODE".equals(command)) {
            // Enable tracking/alarm workflow and report status to backend.
        }
    }
}
