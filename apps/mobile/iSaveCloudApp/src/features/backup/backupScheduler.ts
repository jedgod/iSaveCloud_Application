type SchedulerOptions = {
  intervalMinutes?: number;
  runImmediately?: boolean;
};

export type BackupScheduleHandle = {
  stop: () => void;
};

export function scheduleBackup(
  run: () => Promise<void> | void,
  options: SchedulerOptions = {},
): BackupScheduleHandle {
  const intervalMs = Math.max(
    5 * 60 * 1000,
    Number(options.intervalMinutes || 60) * 60 * 1000,
  );
  let stopped = false;

  const invoke = async () => {
    if (stopped) {
      return;
    }
    try {
      await run();
    } catch {
      // Scheduler intentionally swallows task errors to keep periodic execution alive.
    }
  };

  if (options.runImmediately !== false) {
    void invoke();
  }

  const timer = setInterval(() => {
    void invoke();
  }, intervalMs);

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
