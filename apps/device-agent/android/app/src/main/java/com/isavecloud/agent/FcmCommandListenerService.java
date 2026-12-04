package com.isavecloud.agent;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.isavecloud.agent.sync.AgentSync;
import com.isavecloud.agent.sync.AgentSyncRunner;
import com.isavecloud.agent.sync.AgentSyncScheduler;

/**
 * A push message is only a hint that something may be waiting. It never carries, and this service never acts on, a command: the check-in it starts pulls
 * commands over the signed R7 API (DeviceCommandDispatcher), which is the only path that can lock the device. The message's data is not read beyond its type.
 */
public class FcmCommandListenerService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        if (!"WAKE".equals(message.getData().get("type"))) return;
        // A high-priority message gives this service a short window to run: check in right away (this method already runs off the main thread),
        // and leave a WorkManager run behind if it could not complete, so a network hiccup does not lose the wake-up.
        AgentSync.Outcome outcome = null;
        try {
            outcome = AgentSyncRunner.INSTANCE.runNow(this, "PUSH");
        } catch (RuntimeException e) {
            // fall through to the scheduled retry
        }
        if (outcome == null || outcome.getRetry()) AgentSyncScheduler.INSTANCE.syncSoon(this, "PUSH");
    }

    @Override
    public void onNewToken(String token) {
        // Not sent from here: the check-in reads the current token itself and registers it over the signed API.
        AgentSyncScheduler.INSTANCE.syncSoon(this, "TOKEN");
    }
}
