package com.lewdoherz.forte;

import org.junit.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.Assert.*;

public class RestTimerStateTest {
    private static final String FIRST = "set-a@30000";
    private static final String EXTENDED = "set-a@45000";
    private static final String NEXT = "set-b@60000";

    private long savedGeneration;
    private String savedActive;
    private String savedLast;

    private RestTimerState restore() {
        return new RestTimerState(savedGeneration, savedActive, savedLast, (revision, active, last) -> {
            savedGeneration = revision;
            savedActive = active;
            savedLast = last;
        });
    }

    @Test public void countdownWinsWhenAlarmIsDeferredUntilUnlock() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        assertTrue(state.claimScheduled(FIRST, first)); // native countdown
        assertFalse(state.claimScheduled(FIRST, first)); // late alarm broadcast
        state.cancel(); // web expiry cancels before requesting a foreground alert
        assertFalse(state.claimForeground(FIRST));
        assertEquals(0, restore().arm(FIRST));
    }

    @Test public void alarmStillWorksAfterProcessLoss() {
        long first = restore().arm(FIRST);
        assertTrue(restore().claimScheduled(FIRST, first));
        assertFalse(restore().claimScheduled(FIRST, first));
        assertFalse(restore().claimForeground(FIRST));
    }

    @Test public void skipInvalidatesBothNativeCallbacksEvenAfterRestart() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        state.cancel();
        assertFalse(state.claimScheduled(FIRST, first));
        assertFalse(restore().claimScheduled(FIRST, first));
    }

    @Test public void plusFifteenRejectsOldDeadlineAndDeliversOnlyNewOne() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        long second = state.arm(EXTENDED);
        assertFalse(state.claimScheduled(FIRST, first));
        assertFalse(state.claimForeground(FIRST));
        assertTrue(state.current(EXTENDED, second));
        assertTrue(state.claimScheduled(EXTENDED, second));
        assertFalse(state.claimScheduled(EXTENDED, second));
    }

    @Test public void minusFifteenAcrossZeroCanCompleteImmediately() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        state.cancel();
        assertTrue(state.claimForeground("set-a@15000"));
        assertFalse(state.claimScheduled(FIRST, first));
        assertFalse(state.claimForeground("set-a@15000"));
    }

    @Test public void changingOutputAtSameDeadlineReplacesTheOriginalIntent() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        long updated = state.arm(FIRST);
        assertFalse(state.claimScheduled(FIRST, first));
        assertTrue(state.claimScheduled(FIRST, updated));
    }

    @Test public void staleAlarmCannotReplayAfterAnotherRestHasFired() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        assertTrue(state.claimForeground(FIRST));
        long next = state.arm(NEXT);
        assertTrue(state.claimScheduled(NEXT, next));
        assertFalse(restore().claimScheduled(FIRST, first));
    }

    @Test public void emptyOrWrongExtrasCannotConsumeActiveRest() {
        RestTimerState state = restore();
        long first = state.arm(FIRST);
        assertFalse(state.claimScheduled("", first));
        assertFalse(state.claimScheduled(null, first));
        assertFalse(state.claimScheduled(FIRST, 0));
        assertFalse(state.claimScheduled(NEXT, first));
        assertTrue(state.claimScheduled(FIRST, first));
    }

    @Test public void concurrentForegroundAlarmAndCountdownHaveOneWinner() throws Exception {
        ExecutorService threads = Executors.newFixedThreadPool(3);
        try {
            RestTimerState state = restore();
            for (int i = 1; i <= 100; i++) {
                String key = "set@" + i;
                long revision = state.arm(key);
                CountDownLatch go = new CountDownLatch(1);
                Future<Boolean> alarm = threads.submit(() -> { go.await(); return state.claimScheduled(key, revision); });
                Future<Boolean> timer = threads.submit(() -> { go.await(); return state.claimScheduled(key, revision); });
                Future<Boolean> web = threads.submit(() -> { go.await(); return state.claimForeground(key); });
                go.countDown();
                int wins = (alarm.get() ? 1 : 0) + (timer.get() ? 1 : 0) + (web.get() ? 1 : 0);
                assertEquals(1, wins);
            }
        } finally {
            threads.shutdownNow();
        }
    }

    @Test public void extraCountdownIsLimitedToAffectedDevicesAndShortRests() {
        assertTrue(RestTimerPolicy.supportsCountdown("Xiaomi", "Redmi"));
        assertTrue(RestTimerPolicy.supportsCountdown("xiaomi", "Xiaomi"));
        assertTrue(RestTimerPolicy.supportsCountdown("other", "POCO"));
        assertFalse(RestTimerPolicy.supportsCountdown("Google", "google"));
        assertFalse(RestTimerPolicy.bounded(0));
        for (long seconds : new long[]{15, 30, 45, 60, 90, 120, 180, 300, 315, 600}) {
            assertTrue(RestTimerPolicy.bounded(seconds * 1000));
        }
        assertFalse(RestTimerPolicy.bounded(600_001));
    }

    @Test public void earlyCallbackWaitsWithoutExtendingTheCpuBudget() {
        assertTrue(RestTimerPolicy.waitForDeadline(30_000, 31_000));
        assertTrue(RestTimerPolicy.waitForDeadline(1, 1_001));
        assertFalse(RestTimerPolicy.waitForDeadline(0, 1_000));
        assertFalse(RestTimerPolicy.waitForDeadline(-1, 999));
        assertFalse(RestTimerPolicy.waitForDeadline(30_000, 1_000)); // wall clock moved back
    }

    @Test public void completionChannelsRetainIndependentSoundAndVibration() {
        assertEquals("forte_rest_sv_v2", RestTimerReceiver.channelIdFor(true, true));
        assertEquals("forte_rest_s_v2", RestTimerReceiver.channelIdFor(true, false));
        assertEquals("forte_rest_v_v2", RestTimerReceiver.channelIdFor(false, true));
        assertEquals("forte_rest_quiet_v2", RestTimerReceiver.channelIdFor(false, false));
    }
}
