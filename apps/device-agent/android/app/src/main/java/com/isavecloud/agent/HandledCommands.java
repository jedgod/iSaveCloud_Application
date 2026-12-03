package com.isavecloud.agent;

/** Remembers which commands this device already handled, so a repeated pull or a restart can never lock the device twice. */
public interface HandledCommands {
    boolean contains(String commandId);

    void add(String commandId);
}
