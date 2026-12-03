package com.isavecloud.agent;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;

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
    private static final String PREFS = "isavecloud_agent_commands";
    private static final String HANDLED = "handled";
    private static final String BASE = "/api/v1/r7/agent/commands";

    private final SharedPreferences prefs;
    private final SignedAgentApi api;
    private final DeviceProtectionController controller;

    public DeviceCommandDispatcher(Context context, SignedAgentApi api, DeviceProtectionController controller) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.api = api;
        this.controller = controller;
    }

    /** One pull-and-handle cycle. Returns how many commands were handled. */
    public int pollOnce() throws Exception {
        JSONArray commands = api.post(BASE + "/pull", new JSONObject()).optJSONArray("commands");
        int handled = 0;
        for (int i = 0; commands != null && i < commands.length(); i += 1) {
            if (handle(commands.getJSONObject(i))) handled += 1;
        }
        return handled;
    }

    boolean handle(JSONObject command) throws Exception {
        String id = command.getString("id");
        if (alreadyHandled(id)) return false;
        String expiresAt = command.optString("expiresAt", "");
        if (!expiresAt.isEmpty() && Instant.parse(expiresAt).isBefore(Instant.now())) return false; // the server will record it as expired

        if (!"LOCK_DEVICE".equals(command.optString("action"))) {
            acknowledge(id, "failed", "ACTION_UNSUPPORTED");
            remember(id);
            return true;
        }
        DeviceProtectionController.LockResult result = controller.lockDevice();
        // Remember before reporting: if reporting fails, the device is never locked a second time for the same command.
        remember(id);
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

    private boolean alreadyHandled(String id) {
        return prefs.getStringSet(HANDLED, new HashSet<String>()).contains(id);
    }

    private void remember(String id) {
        Set<String> ids = new HashSet<>(prefs.getStringSet(HANDLED, new HashSet<String>()));
        ids.add(id);
        if (ids.size() > 200) ids.clear(); // commands expire in minutes; the list only needs to cover recent ones
        prefs.edit().putStringSet(HANDLED, ids).apply();
    }
}
