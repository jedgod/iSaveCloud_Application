const MODULE_SYNC_CHANNEL = 'isavecloud.module.sync.v1';

export type ModuleSyncEvent = {
  topic: string;
  action: string;
  source: string;
  payload?: Record<string, unknown>;
  ts: number;
};

export function emitModuleSync(event: Omit<ModuleSyncEvent, 'ts'>) {
  if (typeof window === 'undefined') {
    return;
  }

  const message: ModuleSyncEvent = {
    ...event,
    payload: event.payload ?? {},
    ts: Date.now(),
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(MODULE_SYNC_CHANNEL);
      channel.postMessage(message);
      channel.close();
    }
  } catch {
    // Continue with localStorage fallback.
  }

  try {
    window.localStorage.setItem(MODULE_SYNC_CHANNEL, JSON.stringify(message));
    window.localStorage.removeItem(MODULE_SYNC_CHANNEL);
  } catch {
    // Ignore sync persistence failures.
  }
}

export function subscribeModuleSync(onEvent: (event: ModuleSyncEvent) => void) {
  if (typeof window === 'undefined') {
    return () => undefined;
  }

  let channel: BroadcastChannel | null = null;

  const onStorage = (event: StorageEvent) => {
    if (event.key !== MODULE_SYNC_CHANNEL || !event.newValue) {
      return;
    }

    try {
      onEvent(JSON.parse(event.newValue) as ModuleSyncEvent);
    } catch {
      // Ignore malformed storage events.
    }
  };

  window.addEventListener('storage', onStorage);

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(MODULE_SYNC_CHANNEL);
      channel.onmessage = event => {
        onEvent(event.data as ModuleSyncEvent);
      };
    }
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener('storage', onStorage);
    if (channel) {
      channel.close();
    }
  };
}
