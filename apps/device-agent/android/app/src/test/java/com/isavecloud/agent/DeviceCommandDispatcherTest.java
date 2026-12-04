package com.isavecloud.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Behavior of the dispatcher with the real class under test and recording stand-ins only for the network and Android's lock call. */
public class DeviceCommandDispatcherTest {
    private static final Instant NOW = Instant.parse("2026-12-03T10:00:00Z");
    private static final String ID = "11111111-1111-4111-8111-111111111111";

    private final List<String> calls = new ArrayList<>();
    private final List<JSONObject> bodies = new ArrayList<>();
    private final Set<String> remembered = new HashSet<>();
    private int locks;
    private boolean lockExecutes;
    private String failPath;
    private JSONArray pulled;
    private DeviceCommandDispatcher dispatcher;

    private final HandledCommands store = new HandledCommands() {
        @Override public boolean contains(String id) { return remembered.contains(id); }
        @Override public void add(String id) { calls.add("remember"); remembered.add(id); }
    };

    private final SignedAgentApi api = new SignedAgentApi() {
        @Override public JSONObject post(String path, JSONObject body) throws Exception {
            calls.add(path.substring(path.lastIndexOf('/') + 1));
            bodies.add(body);
            if (failPath != null && path.endsWith(failPath)) throw new Exception("network down");
            return path.endsWith("/pull") ? new JSONObject().put("commands", pulled) : new JSONObject();
        }
    };

    private final LockExecutor lock = new LockExecutor() {
        @Override public DeviceProtectionController.LockResult lockDevice() {
            locks += 1;
            calls.add("lockNow");
            try {
                JSONObject evidence = new JSONObject().put("method", DeviceProtectionController.METHOD).put("managementMode", "DEVICE_OWNER")
                    .put("adminActive", true).put("deviceSecure", true).put("deviceLockedAfter", true).put("observedAt", NOW.toString());
                return lockExecutes ? new DeviceProtectionController.LockResult(true, null, evidence)
                    : new DeviceProtectionController.LockResult(false, "ADMIN_NOT_ACTIVE", evidence);
            } catch (Exception e) { throw new IllegalStateException(e); }
        }
    };

    private static JSONObject command(String action, String expiresAt) throws Exception {
        return new JSONObject().put("id", ID).put("action", action).put("expiresAt", expiresAt);
    }

    @Before public void setUp() {
        lockExecutes = true;
        dispatcher = new DeviceCommandDispatcher(store, api, lock, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test public void locksThenAcknowledgesThenReportsEvidence_inThatOrder() throws Exception {
        assertTrue(dispatcher.handle(command("LOCK_DEVICE", "2026-12-03T10:05:00Z")));
        assertEquals(List.of("lockNow", "remember", "ack", "result"), calls);
        assertEquals("executed", bodies.get(0).getString("outcome"));
        assertEquals(64, bodies.get(0).getString("receiptHash").length());
        assertEquals("DEVICE_OWNER", bodies.get(1).getJSONObject("evidence").getString("managementMode"));
    }

    @Test public void aCommandIsNeverHandledTwice() throws Exception {
        pulled = new JSONArray().put(command("LOCK_DEVICE", "2026-12-03T10:05:00Z"));
        assertEquals(1, dispatcher.pollOnce());
        assertEquals(0, dispatcher.pollOnce());
        assertEquals(1, locks);
    }

    @Test public void aRestartAfterAFailedReportDoesNotLockAgain() throws Exception {
        failPath = "/result";
        try { dispatcher.handle(command("LOCK_DEVICE", "2026-12-03T10:05:00Z")); } catch (Exception expected) { /* the report failed */ }
        failPath = null;
        DeviceCommandDispatcher restarted = new DeviceCommandDispatcher(store, api, lock, Clock.fixed(NOW, ZoneOffset.UTC));
        assertFalse(restarted.handle(command("LOCK_DEVICE", "2026-12-03T10:05:00Z")));
        assertEquals(1, locks);
    }

    @Test public void aRefusedLockIsReportedAsFailedAndSendsNoEvidenceOfSuccess() throws Exception {
        lockExecutes = false;
        assertTrue(dispatcher.handle(command("LOCK_DEVICE", "2026-12-03T10:05:00Z")));
        assertEquals(List.of("lockNow", "remember", "ack"), calls);
        assertEquals("failed", bodies.get(0).getString("outcome"));
        assertEquals("ADMIN_NOT_ACTIVE", bodies.get(0).getString("resultCode"));
    }

    @Test public void unsupportedCommandsAreRefusedHonestlyWithoutLocking() throws Exception {
        assertTrue(dispatcher.handle(command("ENABLE_LOST_MODE", "2026-12-03T10:05:00Z")));
        assertEquals(0, locks);
        assertEquals("failed", bodies.get(0).getString("outcome"));
        assertEquals("ACTION_UNSUPPORTED", bodies.get(0).getString("resultCode"));
    }

    @Test public void anExpiredCommandIsIgnored() throws Exception {
        assertFalse(dispatcher.handle(command("LOCK_DEVICE", "2026-12-03T09:59:00Z")));
        assertEquals(0, locks);
        assertTrue(calls.isEmpty());
    }

    @Test public void receiptHashNamesTheCommandAndTheOutcome() throws Exception {
        String executed = DeviceCommandDispatcher.receiptHash(ID, "executed", null);
        assertTrue(executed.matches("[a-f0-9]{64}"));
        assertEquals(executed, DeviceCommandDispatcher.receiptHash(ID, "executed", null));
        assertFalse(executed.equals(DeviceCommandDispatcher.receiptHash(ID, "failed", null)));
        assertFalse(executed.equals(DeviceCommandDispatcher.receiptHash("22222222-2222-4222-8222-222222222222", "executed", null)));
    }
}
