package com.isavecloud.agent;

import com.isavecloud.agent.r6.AgentApiException;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;

/**
 * Pulls R7 commands and carries out ANDROID_DEVICE_OWNER_LOCK, the lock iSaveCloud's own agent performs as (agent-reported) Device Owner. LOCK_DEVICE and Lost Mode belong to
 * Tenant MDM and are never delivered here; anything this agent cannot do is refused with an honest failed receipt, never acknowledged as executed.
 *
 * Order matters and mirrors what the server records separately:
 *   1. pull        the command is delivered to this device (server: delivered)
 *   2. journal     RECEIVED is written to disk BEFORE Android is asked to lock, so a crash can never lead to a second attempt
 *   3. lockNow()   Android's own lock operation; its evidence, bound to this command's id and the server's one-time nonce, is written to the journal
 *                  (EXECUTED) before anything is sent, so every resend carries the same bound evidence
 *   4. ack         a signed receipt that the agent handled the command (server: acknowledged). This is NOT proof the device is locked.
 *   5. result      the stored evidence of what Android reported (server: verified only if the evidence supports it)
 *
 * Steps 4 and 5 are retried from the journal on every later check-in until the server accepts them, always with the stored evidence: a failed report never
 * causes a second lock. A command the server refuses for good (cancelled, unknown) is marked ABANDONED and not retried.
 */
public class DeviceCommandDispatcher {
    public static final String ANDROID_LOCK = "ANDROID_DEVICE_OWNER_LOCK";
    private static final String BASE = "/api/v1/r7/agent/commands";
    /** The server accepts a late report for 24 hours after delivery; after that there is nothing left to send. */
    private static final long REPORT_WINDOW_MS = 24L * 60 * 60 * 1000;

    private final CommandJournal journal;
    private final SignedAgentApi api;
    private final LockExecutor lock;
    private final Clock clock;

    public DeviceCommandDispatcher(CommandJournal journal, SignedAgentApi api, LockExecutor lock) {
        this(journal, api, lock, Clock.systemUTC());
    }

    DeviceCommandDispatcher(CommandJournal journal, SignedAgentApi api, LockExecutor lock, Clock clock) {
        this.journal = journal;
        this.api = api;
        this.lock = lock;
        this.clock = clock;
    }

    /**
     * One check-in: first finish reporting anything earlier check-ins could not send, then pull and handle new commands. Returns how many new commands were
     * handled. A network failure is thrown after the journal is safe, so the caller can retry later.
     */
    public int pollOnce() throws Exception {
        Exception deferred = null;
        for (CommandJournal.Entry pending : journal.unfinished()) {
            try {
                report(pending);
            } catch (Exception e) {
                if (deferred == null) deferred = e; // keep going: a stuck report must not stop a new lock from being collected
            }
        }
        JSONArray commands = api.post(BASE + "/pull", new JSONObject()).optJSONArray("commands");
        int count = 0;
        for (int i = 0; commands != null && i < commands.length(); i += 1) {
            if (handle(commands.getJSONObject(i))) count += 1;
        }
        if (deferred != null) throw deferred; // so the caller schedules another attempt
        return count;
    }

    boolean handle(JSONObject command) throws Exception {
        String id = command.getString("id");
        CommandJournal.Entry known = journal.get(id);
        if (known != null) {
            // Delivered again (the server's lease ran out before our report arrived): send what is stored, never act again.
            if (!known.finished()) report(known);
            return false;
        }
        String expiresAt = command.optString("expiresAt", "");
        if (!expiresAt.isEmpty() && Instant.parse(expiresAt).isBefore(clock.instant())) return false; // the server will record it as expired
        String action = command.optString("action");
        long now = clock.millis();

        if (!ANDROID_LOCK.equals(action)) {
            CommandJournal.Entry refused = new CommandJournal.Entry(id, action, CommandJournal.EXECUTED, "failed", "ACTION_UNSUPPORTED", null, now);
            journal.put(refused);
            report(refused);
            return true;
        }
        journal.put(new CommandJournal.Entry(id, action, CommandJournal.RECEIVED, null, null, null, now));
        DeviceProtectionController.LockResult result = lock.lockDevice();
        CommandJournal.Entry done = new CommandJournal.Entry(id, action, CommandJournal.EXECUTED, result.executed ? "executed" : "failed",
            result.executed ? null : result.resultCode, bind(result.evidence, id, command.optString("nonce", "")), clock.millis());
        journal.put(done);
        report(done);
        return true;
    }

    /** Names the command and echoes its one-time nonce in the evidence, so the server can tell it was produced for this command and no other. */
    static JSONObject bind(JSONObject evidence, String commandId, String nonce) throws Exception {
        if (evidence == null) return null;
        JSONObject bound = new JSONObject(evidence.toString()).put("commandId", commandId);
        if (!nonce.isEmpty()) bound.put("nonce", nonce);
        return bound;
    }

    /** Moves an entry forward as far as the server allows, writing each accepted step before the next. */
    void report(CommandJournal.Entry entry) throws Exception {
        long now = clock.millis();
        if (now - entry.updatedAtMs > REPORT_WINDOW_MS && !CommandJournal.RECEIVED.equals(entry.stage)) {
            journal.put(entry.at(CommandJournal.ABANDONED, now));
            return;
        }
        try {
            if (CommandJournal.RECEIVED.equals(entry.stage)) {
                // The app stopped between asking Android and recording the answer: report honestly, never retry the lock.
                entry = entry.withOutcome("failed", "EXECUTION_INTERRUPTED", null, now);
                journal.put(entry);
            }
            if (CommandJournal.EXECUTED.equals(entry.stage)) {
                acknowledge(entry.id, entry.outcome, entry.resultCode);
                entry = entry.at(CommandJournal.ACKNOWLEDGED, clock.millis());
                journal.put(entry);
            }
            if (CommandJournal.ACKNOWLEDGED.equals(entry.stage)) {
                if ("executed".equals(entry.outcome) && entry.evidence != null) {
                    api.post(BASE + "/" + entry.id + "/result", new JSONObject().put("evidence", entry.evidence));
                }
                journal.put(entry.at(CommandJournal.REPORTED, clock.millis()));
            }
        } catch (AgentApiException refused) {
            if (!permanent(refused)) throw refused;
            journal.put(entry.at(CommandJournal.ABANDONED, clock.millis()));
        }
    }

    /** The server will not change its answer: a refusal other than timeout, rate limiting or a server error. */
    static boolean permanent(AgentApiException e) {
        int s = e.getStatus();
        return s >= 400 && s < 500 && s != 408 && s != 429 && s != 401;
    }

    private void acknowledge(String commandId, String outcome, String resultCode) throws Exception {
        JSONObject body = new JSONObject().put("receiptHash", receiptHash(commandId, outcome, resultCode)).put("outcome", outcome);
        if (resultCode != null) body.put("resultCode", resultCode);
        api.post(BASE + "/" + commandId + "/ack", body);
    }

    /** SHA-256 (hex) over a fixed description of what the agent did, so the receipt names the command and the outcome it signs for. */
    static String receiptHash(String commandId, String outcome, String resultCode) throws Exception {
        String canonical = "isavecloud-receipt-v1|" + commandId + "|" + outcome + "|" + (resultCode == null ? "" : resultCode);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(canonical.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest) hex.append(String.format("%02x", b));
        return hex.toString();
    }
}
