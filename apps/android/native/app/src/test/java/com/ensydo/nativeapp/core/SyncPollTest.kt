package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.core.SyncPoll.Companion.BACKOFF_MS
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The web's sync-poll.test.ts, for the cases without its event stream. */
@OptIn(ExperimentalCoroutinesApi::class)
class SyncPollTest {
    private class Setup(scope: TestScope) {
        var ok = true
        var syncs = 0
        val poll = SyncPoll(scope, {
            syncs++
            ok
        }, random = { 0.5 })
    }

    private fun TestScope.after(ms: Long) {
        advanceTimeBy(ms)
        runCurrent()
    }

    @Test
    fun aFailedFirstSyncIsRetriedWithAGrowingPauseUntilOneWorks() = runTest {
        val s = Setup(this)
        s.ok = false
        s.poll.run()
        runCurrent()
        assertEquals(1, s.syncs)
        assertEquals(BACKOFF_MS[0], s.poll.delay)
        after(BACKOFF_MS[0])
        assertEquals(2, s.syncs)
        assertEquals(BACKOFF_MS[1], s.poll.delay)
        after(BACKOFF_MS[1])
        assertEquals(3, s.syncs)
        assertEquals(BACKOFF_MS[2], s.poll.delay)
        after(BACKOFF_MS[2])
        assertEquals(4, s.syncs)
        // Capped at the last step.
        assertEquals(BACKOFF_MS[2], s.poll.delay)
        s.ok = true
        after(BACKOFF_MS[2])
        assertEquals(5, s.syncs)
        s.poll.stop()
    }

    @Test
    fun onScreenItPollsWithAGrowingPauseAndOffScreenOnlyRetries() = runTest {
        val s = Setup(this)
        s.poll.run()
        runCurrent()
        assertEquals(BACKOFF_MS[0], s.poll.delay)
        after(BACKOFF_MS[0])
        assertEquals(2, s.syncs)
        assertEquals(BACKOFF_MS[1], s.poll.delay)
        s.poll.visible(false)
        assertNull(s.poll.delay)
        after(10 * BACKOFF_MS[2])
        assertEquals(2, s.syncs)
        // Shown again: it catches up at once.
        s.poll.visible(true)
        runCurrent()
        assertEquals(3, s.syncs)
        // Off screen, a failure is still retried.
        s.poll.visible(false)
        s.ok = false
        s.poll.online()
        runCurrent()
        assertEquals(4, s.syncs)
        assertEquals(BACKOFF_MS[0], s.poll.delay)
        s.poll.stop()
    }

    @Test
    fun aSyncAskedForWhileOneRunsFollowsItOnce() = runTest {
        val gate = CompletableDeferred<Unit>()
        var syncs = 0
        val poll = SyncPoll(this, {
            syncs++
            if (syncs == 1) gate.await()
            true
        }, random = { 0.5 })
        poll.run()
        runCurrent()
        poll.run()
        poll.online()
        gate.complete(Unit)
        runCurrent()
        assertEquals(2, syncs)
        poll.stop()
    }

    @Test
    fun anUnlockThatFailedIsRetriedLikeASync() = runTest {
        val s = Setup(this)
        s.poll.failed()
        assertEquals(BACKOFF_MS[0], s.poll.delay)
        after(BACKOFF_MS[0])
        assertEquals(1, s.syncs)
        s.poll.stop()
    }

    /** The main thread's immediate dispatch: a sync that doesn't suspend ends inside run(). */
    @Test
    fun aSyncThatEndsAtOnceStillLeavesThePollRunning() = runTest(UnconfinedTestDispatcher()) {
        var syncs = 0
        val poll = SyncPoll(this, {
            syncs++
            false
        }, random = { 0.5 })
        poll.run()
        assertEquals(1, syncs)
        assertEquals(BACKOFF_MS[0], poll.delay)
        poll.run()
        assertEquals(2, syncs)
        advanceTimeBy(BACKOFF_MS[1] + 1)
        assertEquals(3, syncs)
        poll.stop()
    }

    @Test
    fun thePausesAreSpreadByHalfEitherWay() = runTest {
        val poll = SyncPoll(this, { false }, random = { 0.0 })
        poll.run()
        runCurrent()
        assertEquals(BACKOFF_MS[0] / 2, poll.delay)
        poll.stop()
    }
}
