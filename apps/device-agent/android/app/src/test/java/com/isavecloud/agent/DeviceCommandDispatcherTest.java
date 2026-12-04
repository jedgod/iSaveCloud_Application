package com.isavecloud.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.isavecloud.agent.r6.AgentApiException;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Behavior of the dispatcher with the real class under test and recording stand-ins only for the network, the journal's storage and Android's lock call. */
public class DeviceCommandDispatcherTest {
    private static final Instant NOW = Instant.parse("2026-12-03T10:00:00Z");
    private static final String ID = "11111111-1111-4111-8111-111111111111";
    private static final String LOCK = DeviceCommandDispatcher.ANDROID_LOCK;

    private final List<String> calls = new ArrayList<>();
    private final List<JSONObject> bodies = new ArrayList<>();
    private int locks;
    private boolean lockExecutes;
    private String failPath;
    private Exception failWith;
    private JSONArray pulled;
    private Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);

    /** In-memory journal with the same contract as SharedPreferencesCommandJournal. */
    private final Map<String, String> disk = new LinkedHashMap<>();
    private final CommandJournal journal = new CommandJournal() {
        @Override public Entry get(String id) {
            try { return disk.containsKey(id) ? Entry.fromJson(disk.get(id)) : null; } catch (Exception e) { throw new IllegalStateException(e); }
        }
        @Override public void put(Entry entry) { calls.add("journal:" + entry.stage); disk.put(entry.id, entry.toJson()); }
        @Override public List<Entry> unfinished() {
            List<Entry> out = new ArrayList<>();
            for (String id : disk.keySet()) { Entry e = get(id); if (!e.finished()) out.add(e); }
            out.sort(Comparator.comparingLong(x -> x.updatedAtMs));
            return out;
        }
    };

    private final SignedAgentApi api = (path, body) -> {
        calls.add(path.substring(path.lastIndexOf('/') + 1));
        bodies.add(body);
        if (failPath != null && path.endsWith(failPath)) throw failWith;
        return path.endsWith("/pull") ? new JSONObject().put("commands", pulled == null ? new JSONArray() : pulled) : new JSONObject();
    };

    private final LockExecutor lock = () -> {
        locks += 1;
        calls.add("lockNow");
        try {
            JSONObject evidence = new JSONObject().put("method", DeviceProtectionController.METHOD).put("managementMode", "DEVICE_OWNER")
                .put("adminActive", true).put("deviceSecure", true).put("deviceLockedAfter", true).put("observedAt", NOW.toString());
            return lockExecutes ? new DeviceProtectionController.LockResult(true, null, evidence)
                : new DeviceProtectionController.LockResult(false, "ADMIN_NOT_ACTIVE", evidence);
        } catch (Exception e) { throw new IllegalStateException(e); }
    };

    private DeviceCommandDispatcher dispatcher() { return new DeviceCommandDispatcher(journal, api, lock, clock); }

    private static final String NONCE = "ab".repeat(32);

    private static JSONObject command(String action, String expiresAt) throws Exception {
        return new JSONObject().put("id", ID).put("action", action).put("expiresAt", expiresAt).put("nonce", NONCE);
    }

    private String stage() { return journal.get(ID).stage; }

    @Before public void setUp() { lockExecutes = true; failWith = new IOException("network down"); }

    @Test public void journalsBeforeLocking_thenLocksAcknowledgesAndReportsEvidence_inThatOrder() throws Exception {
        assertTrue(dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")));
        assertEquals(List.of("journal:RECEIVED", "lockNow", "journal:EXECUTED", "ack", "journal:ACKNOWLEDGED", "result", "journal:REPORTED"), calls);
        assertEquals("executed", bodies.get(0).getString("outcome"));
        assertEquals(64, bodies.get(0).getString("receiptHash").length());
        assertEquals("DEVICE_OWNER", bodies.get(1).getJSONObject("evidence").getString("managementMode"));
    }

    @Test public void theEvidenceNamesTheCommandAndEchoesItsNonce_andIsJournaledThatWay() throws Exception {
        dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z"));
        JSONObject sent = bodies.get(1).getJSONObject("evidence");
        assertEquals(ID, sent.getString("commandId"));
        assertEquals(NONCE, sent.getString("nonce"));
        assertEquals(sent.toString(), journal.get(ID).evidence.toString());
    }

    @Test public void aRedeliveredCommandKeepsTheOriginalNonceInItsEvidence() throws Exception {
        failPath = "/result";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); } catch (IOException expected) { /* network */ }
        failPath = null; bodies.clear();
        // The server hands the command out again; whatever it carries now, the stored evidence is what was bound when Android locked.
        assertFalse(dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z").put("nonce", "cd".repeat(32))));
        assertEquals(NONCE, bodies.get(0).getJSONObject("evidence").getString("nonce"));
        assertEquals(1, locks);
    }

    @Test public void aCommandIsNeverHandledTwice() throws Exception {
        pulled = new JSONArray().put(command(LOCK, "2026-12-03T10:05:00Z"));
        assertEquals(1, dispatcher().pollOnce());
        assertEquals(0, dispatcher().pollOnce());
        assertEquals(1, locks);
    }

    @Test public void ackSucceedsResultFails_theStoredEvidenceIsRetriedWithoutLockingAgain() throws Exception {
        failPath = "/result";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); fail("the report failed"); } catch (IOException expected) { /* network */ }
        assertEquals(CommandJournal.ACKNOWLEDGED, stage());
        JSONObject sentFirst = bodies.get(1).getJSONObject("evidence");

        failPath = null; calls.clear(); bodies.clear();
        clock = Clock.fixed(NOW.plusSeconds(600), ZoneOffset.UTC); // ten minutes later, after a restart
        assertEquals(0, dispatcher().pollOnce());
        assertEquals(List.of("result", "journal:REPORTED", "pull"), calls); // no second ack, no second lock
        assertEquals(sentFirst.toString(), bodies.get(0).getJSONObject("evidence").toString()); // the same evidence, not a new observation
        assertEquals(1, locks);
    }

    @Test public void aFailedAcknowledgmentIsRetriedFromTheJournal() throws Exception {
        failPath = "/ack";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); fail("the ack failed"); } catch (IOException expected) { /* network */ }
        assertEquals(CommandJournal.EXECUTED, stage());
        failPath = null; calls.clear();
        dispatcher().pollOnce();
        assertEquals(List.of("ack", "journal:ACKNOWLEDGED", "result", "journal:REPORTED", "pull"), calls);
        assertEquals(1, locks);
    }

    @Test public void aCommandDeliveredAgainAfterTheLeaseRanOutSendsTheStoredReportOnly() throws Exception {
        failPath = "/ack";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); } catch (IOException expected) { /* network */ }
        failPath = null; calls.clear();
        assertFalse(dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")));
        assertEquals(List.of("ack", "journal:ACKNOWLEDGED", "result", "journal:REPORTED"), calls);
        assertEquals(1, locks);
    }

    @Test public void aStuckReportDoesNotStopANewCommandFromBeingCollected() throws Exception {
        failPath = "/result";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); } catch (IOException expected) { /* network */ }
        pulled = new JSONArray().put(new JSONObject().put("id", "22222222-2222-4222-8222-222222222222").put("action", "REQUEST_LOCATION").put("expiresAt", "2026-12-03T10:05:00Z"));
        try { dispatcher().pollOnce(); fail("the stuck report is still reported as a failure"); } catch (IOException expected) { /* retried later */ }
        assertTrue(calls.contains("pull"));
        assertEquals(CommandJournal.REPORTED, journal.get("22222222-2222-4222-8222-222222222222").stage);
    }

    @Test public void anInterruptedAttemptIsReportedAsFailedAndNeverRetried() throws Exception {
        journal.put(new CommandJournal.Entry(ID, LOCK, CommandJournal.RECEIVED, null, null, null, NOW.toEpochMilli()));
        calls.clear();
        dispatcher().pollOnce();
        assertEquals(0, locks);
        assertEquals("failed", bodies.get(0).getString("outcome"));
        assertEquals("EXECUTION_INTERRUPTED", bodies.get(0).getString("resultCode"));
        assertFalse(calls.contains("result"));
        assertEquals(CommandJournal.REPORTED, stage());
    }

    @Test public void aPermanentRefusalIsAbandonedButATransientOneIsRetried() throws Exception {
        failPath = "/ack"; failWith = new AgentApiException(503, null, "busy");
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); } catch (AgentApiException expected) { /* retry later */ }
        assertEquals(CommandJournal.EXECUTED, stage());
        failWith = new AgentApiException(409, "COMMAND_NOT_ACTIVE", "gone");
        dispatcher().pollOnce();
        assertEquals(CommandJournal.ABANDONED, stage());
        calls.clear(); failPath = null;
        dispatcher().pollOnce();
        assertEquals(List.of("pull"), calls);
    }

    @Test public void reportsOlderThanTheServerWindowAreAbandoned() throws Exception {
        failPath = "/ack";
        try { dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")); } catch (IOException expected) { /* network */ }
        failPath = null; calls.clear();
        clock = Clock.fixed(NOW.plusSeconds(25 * 3600), ZoneOffset.UTC);
        dispatcher().pollOnce();
        assertEquals(List.of("journal:ABANDONED", "pull"), calls);
    }

    @Test public void aRefusedLockIsReportedAsFailedAndSendsNoEvidenceOfSuccess() throws Exception {
        lockExecutes = false;
        assertTrue(dispatcher().handle(command(LOCK, "2026-12-03T10:05:00Z")));
        assertFalse(calls.contains("result"));
        assertEquals("failed", bodies.get(0).getString("outcome"));
        assertEquals("ADMIN_NOT_ACTIVE", bodies.get(0).getString("resultCode"));
    }

    @Test public void onlyTheAndroidDeviceOwnerLockLocks_anythingElseIsRefusedHonestly() throws Exception {
        for (String action : new String[] {"LOCK_DEVICE", "ENABLE_LOST_MODE"}) {
            disk.clear(); bodies.clear();
            assertTrue(dispatcher().handle(command(action, "2026-12-03T10:05:00Z")));
            assertEquals("failed", bodies.get(0).getString("outcome"));
            assertEquals("ACTION_UNSUPPORTED", bodies.get(0).getString("resultCode"));
        }
        assertEquals(0, locks);
    }

    @Test public void anExpiredCommandIsIgnored() throws Exception {
        assertFalse(dispatcher().handle(command(LOCK, "2026-12-03T09:59:00Z")));
        assertEquals(0, locks);
        assertTrue(calls.isEmpty());
        assertNull(journal.get(ID));
    }

    @Test public void theJournalRoundTripsAndKeepsTheEvidence() throws Exception {
        CommandJournal.Entry entry = new CommandJournal.Entry(ID, LOCK, CommandJournal.EXECUTED, "executed", null, new JSONObject().put("deviceLockedAfter", true), 5L);
        CommandJournal.Entry back = CommandJournal.Entry.fromJson(entry.toJson());
        assertEquals(entry.toJson(), back.toJson());
        assertNull(back.resultCode);
        assertTrue(back.evidence.getBoolean("deviceLockedAfter"));
    }

    @Test public void receiptHashNamesTheCommandAndTheOutcome() throws Exception {
        String executed = DeviceCommandDispatcher.receiptHash(ID, "executed", null);
        assertTrue(executed.matches("[a-f0-9]{64}"));
        assertEquals(executed, DeviceCommandDispatcher.receiptHash(ID, "executed", null));
        assertFalse(executed.equals(DeviceCommandDispatcher.receiptHash(ID, "failed", null)));
        assertFalse(executed.equals(DeviceCommandDispatcher.receiptHash("22222222-2222-4222-8222-222222222222", "executed", null)));
    }
}
