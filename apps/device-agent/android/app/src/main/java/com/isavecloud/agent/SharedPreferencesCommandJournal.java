package com.isavecloud.agent;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/** The command journal in private app storage (backup is disabled in the manifest). Finished entries are pruned after a week. */
public class SharedPreferencesCommandJournal implements CommandJournal {
    private static final String PREFS = "isavecloud_agent_command_journal";
    private static final String PREFIX = "cmd:";
    private static final long KEEP_FINISHED_MS = 7L * 24 * 60 * 60 * 1000;

    private final SharedPreferences prefs;

    public SharedPreferencesCommandJournal(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public synchronized Entry get(String commandId) {
        String text = prefs.getString(PREFIX + commandId, null);
        if (text == null) return null;
        try {
            return Entry.fromJson(text);
        } catch (Exception corrupt) {
            // An unreadable entry still means "seen": never run the command again.
            return new Entry(commandId, "UNKNOWN", ABANDONED, "failed", "JOURNAL_UNREADABLE", null, System.currentTimeMillis());
        }
    }

    @Override
    public synchronized void put(Entry entry) {
        SharedPreferences.Editor edit = prefs.edit().putString(PREFIX + entry.id, entry.toJson());
        long now = System.currentTimeMillis();
        for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
            if (!e.getKey().startsWith(PREFIX) || e.getKey().equals(PREFIX + entry.id)) continue;
            try {
                Entry old = Entry.fromJson(String.valueOf(e.getValue()));
                if (old.finished() && now - old.updatedAtMs > KEEP_FINISHED_MS) edit.remove(e.getKey());
            } catch (Exception ignored) {
                // keep unreadable entries: they still block a repeat
            }
        }
        // commit(), not apply(): the stage must be on disk before the next step (the lock, or a report), or a crash could repeat or lose it.
        if (!edit.commit()) throw new IllegalStateException("Could not write the command journal");
    }

    @Override
    public synchronized List<Entry> unfinished() {
        List<Entry> out = new ArrayList<>();
        for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
            if (!e.getKey().startsWith(PREFIX)) continue;
            try {
                Entry entry = Entry.fromJson(String.valueOf(e.getValue()));
                if (!entry.finished()) out.add(entry);
            } catch (Exception ignored) {
                // unreadable: nothing to report
            }
        }
        out.sort(Comparator.comparingLong(x -> x.updatedAtMs));
        return out;
    }
}
