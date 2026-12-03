package com.isavecloud.agent;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.HashSet;
import java.util.Set;

/** Persists handled command ids in private app storage. */
public class SharedPreferencesHandledCommands implements HandledCommands {
    private static final String PREFS = "isavecloud_agent_commands";
    private static final String HANDLED = "handled";
    private static final int MAX_REMEMBERED = 200; // commands expire in minutes; the list only needs to cover recent ones

    private final SharedPreferences prefs;

    public SharedPreferencesHandledCommands(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public synchronized boolean contains(String commandId) {
        return prefs.getStringSet(HANDLED, new HashSet<String>()).contains(commandId);
    }

    @Override
    public synchronized void add(String commandId) {
        Set<String> ids = new HashSet<>(prefs.getStringSet(HANDLED, new HashSet<String>()));
        ids.add(commandId);
        if (ids.size() > MAX_REMEMBERED) {
            ids.clear();
            ids.add(commandId);
        }
        // commit(), not apply(): the id must be on disk before the command is reported, or a crash could lock the device twice.
        prefs.edit().putStringSet(HANDLED, ids).commit();
    }
}
