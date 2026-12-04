package com.isavecloud.agent;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;

/**
 * The device's durable record of every command it has seen and how far it got. It replaces a plain "handled" list, so that what the device did is never
 * lost when a report fails: the outcome and Android's evidence are written here BEFORE they are sent, and a later check-in sends the stored record
 * instead of running the command again.
 *
 * Stages, in order:
 *   RECEIVED      written just before the lock is attempted. Found on restart = the app died mid-attempt: reported as failed (EXECUTION_INTERRUPTED),
 *                 never retried, because the device cannot tell whether Android acted.
 *   EXECUTED      the attempt finished; outcome, result code and evidence are stored. The signed acknowledgment is pending.
 *   ACKNOWLEDGED  the server accepted the acknowledgment. For an executed lock the signed evidence is pending.
 *   REPORTED      finished: everything the server needs has been accepted.
 *   ABANDONED     finished: the server refused the report for good (for example the command was cancelled). Kept for the record, not retried.
 */
public interface CommandJournal {
    String RECEIVED = "RECEIVED";
    String EXECUTED = "EXECUTED";
    String ACKNOWLEDGED = "ACKNOWLEDGED";
    String REPORTED = "REPORTED";
    String ABANDONED = "ABANDONED";

    /** The entry for this command, or null if the device has never seen it. */
    Entry get(String commandId);

    /** Stores the entry durably (on disk) before returning. */
    void put(Entry entry);

    /** Entries not yet REPORTED or ABANDONED, oldest first. */
    List<Entry> unfinished();

    final class Entry {
        public final String id;
        public final String action;
        public final String stage;
        public final String outcome;     // "executed" or "failed"; null while RECEIVED
        public final String resultCode;  // why it failed, or null
        public final JSONObject evidence; // what Android reported, or null
        public final long updatedAtMs;

        public Entry(String id, String action, String stage, String outcome, String resultCode, JSONObject evidence, long updatedAtMs) {
            this.id = id;
            this.action = action;
            this.stage = stage;
            this.outcome = outcome;
            this.resultCode = resultCode;
            this.evidence = evidence;
            this.updatedAtMs = updatedAtMs;
        }

        public boolean finished() {
            return REPORTED.equals(stage) || ABANDONED.equals(stage);
        }

        public Entry at(String newStage, long nowMs) {
            return new Entry(id, action, newStage, outcome, resultCode, evidence, nowMs);
        }

        public Entry withOutcome(String newOutcome, String newResultCode, JSONObject newEvidence, long nowMs) {
            return new Entry(id, action, EXECUTED, newOutcome, newResultCode, newEvidence, nowMs);
        }

        public String toJson() {
            try {
                return new JSONObject().put("id", id).put("action", action).put("stage", stage).put("outcome", outcome == null ? JSONObject.NULL : outcome)
                    .put("resultCode", resultCode == null ? JSONObject.NULL : resultCode).put("evidence", evidence == null ? JSONObject.NULL : evidence)
                    .put("updatedAtMs", updatedAtMs).toString();
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }

        public static Entry fromJson(String text) throws JSONException {
            JSONObject o = new JSONObject(text);
            return new Entry(o.getString("id"), o.getString("action"), o.getString("stage"), o.isNull("outcome") ? null : o.getString("outcome"),
                o.isNull("resultCode") ? null : o.getString("resultCode"), o.isNull("evidence") ? null : o.getJSONObject("evidence"), o.getLong("updatedAtMs"));
        }
    }
}
