package com.isavecloud.agent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;

/**
 * Pulls R7 commands and carries out LOCK_DEVICE.
 *
 * Order matters and mirrors what the server records separately:
 *   1. pull        the command is delivered to this device (server: delivered)
 *   2. lockNow()   Android's own lock operation
 *   3. ack         a signed receipt that the agent handled the command (server: acknowledged). This is NOT proof the device is locked.
 *   4. result      what Android reported afterwards, as evidence (server: verified only if the evidence supports it)
 *
 * A command is handled at most once on this device (its id is remembered), so a repeated pull or a restart cannot lock the device twice.
 * Commands the agent does not support are refused with an honest failed receipt, never acknowledged as executed.
 */
public class DeviceCommandDispatcher {
    private static final String BASE = "/api/v1/r7/agent/commands";

    private final HandledCommands handled;
    private final SignedAgentApi api;
    private final LockExecutor lock;
    private final Clock clock;

    public DeviceCommandDispatcher(HandledCommands handled, SignedAgentApi api, LockExecutor lock) {
        this(handled, api, lock, Clock.systemUTC());
    }

    DeviceCommandDispatcher(HandledCommands handled, SignedAgentApi api, LockExecutor lock, Clock clock) {
        this.handled = handled;
        this.api = api;
        this.lock = lock;
        this.clock = clock;
    }

    /** One pull-and-handle cycle. Returns how many commands were handled. */
    public int pollOnce() throws Exception {
        JSONArray commands = api.post(BASE + "/pull", new JSONObject()).optJSONArray("commands");
        int count = 0;
        for (int i = 0; commands != null && i < commands.length(); i += 1) {
            if (handle(commands.getJSONObject(i))) count += 1;
        }
        return count;
    }

    boolean handle(JSONObject command) throws Exception {
        String id = command.getString("id");
        if (handled.contains(id)) return false;
        String expiresAt = command.optString("expiresAt", "");
        if (!expiresAt.isEmpty() && Instant.parse(expiresAt).isBefore(clock.instant())) return false; // the server will record it as expired

        if (!"LOCK_DEVICE".equals(command.optString("action"))) {
            acknowledge(id, "failed", "ACTION_UNSUPPORTED");
            handled.add(id);
            return true;
        }
        DeviceProtectionController.LockResult result = lock.lockDevice();
        // Remember before reporting: if reporting fails, the device is never locked a second time for the same command.
        handled.add(id);
        if (!result.executed) {
            acknowledge(id, "failed", result.resultCode);
            return true;
        }
        acknowledge(id, "executed", null);
        api.post(BASE + "/" + id + "/result", new JSONObject().put("evidence", result.evidence));
        return true;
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
