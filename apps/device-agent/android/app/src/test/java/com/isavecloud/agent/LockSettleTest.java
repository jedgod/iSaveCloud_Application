package com.isavecloud.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * The wait after lockNow(): Android locks asynchronously, and a slow or busy device can take seconds to report it. Found in the remote emulator
 * test: the lock screen appeared about 3.8 s after lockNow(), after the old 2.5 s wait, so a real lock was reported as not locked.
 */
public class LockSettleTest {
    /** A simulated clock: sleeping advances time; Android reports the lock once lockedAtMs is reached. */
    private static final class Sim {
        long now = 0; int checks = 0; final long lockedAtMs;
        Sim(long lockedAtMs) { this.lockedAtMs = lockedAtMs; }
        boolean locked() { checks++; return now >= lockedAtMs; }
        boolean run(long timeoutMs) { return DeviceProtectionController.awaitLocked(this::locked, () -> now, ms -> now += ms, timeoutMs, 100); }
    }

    @Test public void aLockThatTakesLongerThanTheOldWaitIsStillReported() {
        Sim slow = new Sim(3_800);
        assertTrue("the lock Android reports at 3.8 s must be seen", slow.run(10_000));
        assertTrue("and the wait ends when it is seen, not at the timeout", slow.now < 4_000);
    }

    @Test public void theOldWaitWouldHaveMissedTheSameLock() {
        assertFalse(new Sim(3_800).run(2_500));
    }

    @Test public void aFastLockIsReportedWithoutWaiting() {
        Sim fast = new Sim(0);
        assertTrue(fast.run(10_000));
        assertEquals(0, fast.now);
        assertEquals(1, fast.checks);
    }

    @Test public void aLockAndroidNeverReportsIsNotClaimedAfterTheTimeout() {
        Sim never = new Sim(Long.MAX_VALUE);
        assertFalse("a timeout is never treated as locked", never.run(10_000));
        assertTrue(never.now >= 10_000 && never.now < 10_200);
    }

    @Test public void aLockReportedExactlyAtTheDeadlineIsSeenByTheFinalCheck() {
        assertTrue(new Sim(10_000).run(10_000));
    }
}
