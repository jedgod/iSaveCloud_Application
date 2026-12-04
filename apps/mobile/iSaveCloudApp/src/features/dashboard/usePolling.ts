import {useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';

export type PollingState = {
  /** True after two failed refreshes in a row: what is on screen is the last known value, not live. */
  stale: boolean;
  /** When the last refresh succeeded, or null if none has yet. */
  lastOkAt: number | null;
};

/**
 * Runs `task` now and then every `intervalMs`, but only while the app is in the foreground: the timer stops in the background (no battery or data use) and a refresh runs
 * as soon as the app returns. A failure keeps the previous data and is reported through `stale` instead of being swallowed.
 */
export function usePolling(task: () => Promise<void>, intervalMs: number, deps: ReadonlyArray<unknown>, enabled = true): PollingState {
  const [state, setState] = useState<PollingState>({stale: false, lastOkAt: null});
  const taskRef = useRef(task);
  taskRef.current = task;

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setInterval> | null = null;

    const run = async () => {
      try {
        await taskRef.current();
        failures = 0;
        if (!cancelled) setState({stale: false, lastOkAt: Date.now()});
      } catch {
        failures += 1;
        if (!cancelled && failures >= 2) setState(previous => (previous.stale ? previous : {...previous, stale: true}));
      }
    };
    const start = () => {
      if (timer) return;
      void run();
      timer = setInterval(() => void run(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', next => (next === 'active' ? start() : stop()));
    return () => {
      cancelled = true;
      stop();
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, enabled, ...deps]);

  return state;
}
