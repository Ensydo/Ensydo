package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.core.SyncPoll.Companion.BACKOFF_MS
import com.ensydo.nativeapp.core.SyncPoll.Companion.CATCH_UP_SPREAD_MS
import com.ensydo.nativeapp.core.SyncPoll.Companion.ONLINE_ANSWER_MS
import com.ensydo.nativeapp.core.SyncPoll.Companion.ONLINE_MS
import com.ensydo.nativeapp.core.SyncPoll.Companion.ONLINE_RETRY_MS
import com.ensydo.nativeapp.core.SyncPoll.Companion.STALE_MS
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web's sync-poll.test.ts. */
@OptIn(ExperimentalCoroutinesApi::class)
class SyncPollTest {
    private class Setup(scope: TestScope, random: Double = 0.5) {
        var ok = true
        var syncs = 0
        var reconnects = 0
        val poll = SyncPoll(scope, {
            syncs++
            ok
        }, reconnect = { reconnects++ }, random = { random }, now = { scope.testScheduler.currentTime + 1 })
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
        assertEquals(ONLINE_RETRY_MS, s.poll.delay)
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
        }, random = { 0.5 }, now = { testScheduler.currentTime })
        poll.run()
        runCurrent()
        poll.run()
        poll.online()
        gate.complete(Unit)
        runCurrent()
        assertEquals(2, syncs)
        poll.stop()
    }

    /** ASoWGrDf: the running sync dies with the old network, after the new one came up. */
    @Test
    fun backOnlineWhileASyncRunsThatFailsItSyncsAtOnceAndOnlyOnce() = runTest {
        val gate = CompletableDeferred<Unit>()
        var syncs = 0
        val poll = SyncPoll(this, {
            syncs++
            if (syncs == 1) gate.await()
            false
        }, random = { 0.5 }, now = { testScheduler.currentTime })
        poll.run()
        runCurrent()
        poll.online()
        gate.complete(Unit)
        runCurrent()
        assertEquals(2, syncs)
        // That one failed as well: soon again, not at once.
        assertEquals(ONLINE_RETRY_MS, poll.delay)
        poll.stop()
    }

    /** Each sync asks one request, which hangs until it's given up or [answer]ed. */
    private class Hanging(scope: TestScope) {
        val requests = mutableListOf<Unanswered>()
        /** An unlock or a log-out runs: its sync is waited for. */
        var accountFlow = false
        private val ends = mutableListOf<CompletableDeferred<Boolean>>()
        val syncs get() = requests.size
        val poll = SyncPoll(scope, {
            requests += Unanswered()
            CompletableDeferred<Boolean>().also { ends += it }.await()
        }, random = { 0.5 }, now = { scope.testScheduler.currentTime }, unanswered = { if (accountFlow) null else requests.lastOrNull() }, io = StandardTestDispatcher(scope.testScheduler))

        /** Its answer begins and the sync ends well; false when the request was given up before. */
        fun answer(n: Int) = requests[n].over().also { ends[n].complete(it) }
    }

    // @feature:sync.live
    /** VPnHgBvN: what was asked over the lost network hangs until its time is up, a minute later. */
    @Test
    fun backOnlineARequestThatHangsIsGivenUpAndOnlyThatOne() = runTest {
        val s = Hanging(this)
        s.poll.run()
        runCurrent()
        s.poll.online()
        after(ONLINE_ANSWER_MS - 1)
        assertEquals(1, s.syncs)
        after(1)
        assertFalse(s.answer(0))
        runCurrent()
        // The next sync, at once. It started on the new network: it may take its time.
        assertEquals(2, s.syncs)
        after(10 * ONLINE_ANSWER_MS)
        assertTrue(s.answer(1))
        runCurrent()
        assertEquals(2, s.syncs)
        s.poll.stop()
    }

    @Test
    fun backOnlineTwiceInQuickSuccessionGivesUpOneRequestInItsTime() = runTest {
        val s = Hanging(this)
        s.poll.run()
        runCurrent()
        s.poll.online()
        after(ONLINE_ANSWER_MS / 2)
        s.poll.online()
        after(ONLINE_ANSWER_MS / 2)
        // Counted from the first time, not put off by the second.
        assertFalse(s.answer(0))
        runCurrent()
        assertEquals(2, s.syncs)
        after(10 * ONLINE_ANSWER_MS)
        assertTrue(s.answer(1))
        s.poll.stop()
    }

    @Test
    fun backOnlineASlowAnswerThatBeginsInTimeIsUsed() = runTest {
        val s = Hanging(this)
        s.poll.run()
        runCurrent()
        s.poll.online()
        after(ONLINE_ANSWER_MS - 1)
        assertTrue(s.answer(0))
        runCurrent()
        // The one for what came meanwhile, which isn't given up either.
        assertEquals(2, s.syncs)
        after(10 * ONLINE_ANSWER_MS)
        assertTrue(s.answer(1))
        s.poll.stop()
    }

    @Test
    fun anAccountFlowThatStartsMeanwhileKeepsTheRequest() = runTest {
        val s = Hanging(this)
        s.poll.run()
        runCurrent()
        s.poll.online()
        after(ONLINE_ANSWER_MS - 1)
        s.accountFlow = true
        after(10 * ONLINE_ANSWER_MS)
        assertTrue(s.answer(0))
        s.poll.stop()
    }

    /** A log-out stops the poll and syncs itself: nothing of it is given up. */
    @Test
    fun stoppedNothingIsGivenUpAnyMore() = runTest {
        val s = Hanging(this)
        s.poll.run()
        runCurrent()
        s.poll.online()
        after(ONLINE_ANSWER_MS / 2)
        s.poll.stop()
        after(10 * ONLINE_ANSWER_MS)
        assertTrue(s.answer(0))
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
        }, random = { 0.5 }, now = { testScheduler.currentTime })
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
        val poll = SyncPoll(this, { false }, random = { 0.0 }, now = { testScheduler.currentTime })
        poll.run()
        runCurrent()
        assertEquals(BACKOFF_MS[0] / 2, poll.delay)
        poll.stop()
    }

    @Test
    fun pollsNothingWhileTheStreamIsUpAndPinging() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        runCurrent()
        // The catch-up on connecting.
        assertEquals(1, s.syncs)
        repeat(40) {
            after(25_000)
            s.poll.heard("ping")
        }
        assertEquals(1, s.syncs)
        s.poll.stop()
    }

    @Test
    fun syncsOnEverySyncEventAndOnceMoreForOneThatCameWhileItRan() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        s.poll.heard("sync")
        s.poll.heard("sync")
        runCurrent()
        assertEquals(2, s.syncs)
        s.poll.heard("sync")
        runCurrent()
        assertEquals(3, s.syncs)
        s.poll.stop()
    }

    // Someone else writes task after task in a shared list: each push makes the server say "sync",
    // but what comes while a pull runs is one more pull after it, not one each, and nothing more.
    // @feature:share.live
    @Test
    fun aBurstOfSyncEventsWhileAPullRunsIsOneMorePull() = runTest {
        var syncs = 0
        var gate = CompletableDeferred<Unit>()
        val poll = SyncPoll(this, {
            syncs++
            gate.await()
            true
        }, random = { 0.5 }, now = { testScheduler.currentTime + 1 })
        poll.heard("ready")
        runCurrent()
        assertEquals(1, syncs)
        repeat(5) { poll.heard("sync") }
        runCurrent()
        assertEquals("none while the first pull runs", 1, syncs)
        val first = gate
        gate = CompletableDeferred()
        first.complete(Unit)
        runCurrent()
        assertEquals("the burst is one pull", 2, syncs)
        gate.complete(Unit)
        runCurrent()
        after(STALE_MS - 1)
        assertEquals("then nothing until the next event", 2, syncs)
        poll.stop()
    }

    @Test
    fun pollsWithAGrowingPauseWhileTheStreamIsDownAndStopsOnceItIsBack() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        runCurrent()
        s.poll.down()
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
        // Reconnected (after a long cut): it catches up once, then no more polls.
        s.poll.heard("ready")
        runCurrent()
        assertEquals(5, s.syncs)
        assertEquals(STALE_MS, s.poll.delay)
        s.poll.stop()
    }

    @Test
    fun takesASilentStreamForDeadReconnectsItAndPollsUntilItIsHeardAgain() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        runCurrent()
        after(STALE_MS)
        assertEquals(1, s.reconnects)
        assertFalse(s.poll.live)
        assertEquals(2, s.syncs)
        after(BACKOFF_MS[0])
        assertEquals(3, s.syncs)
        s.poll.stop()
    }

    @Test
    fun afterAShortCutItCatchesUpAtARandomMomentWithinTheSpreadNotAtOnce() = runTest {
        val s = Setup(this, random = 0.25)
        s.poll.heard("ready")
        runCurrent()
        after(20_000)
        s.poll.heard("ping")
        s.poll.down()
        after(5_000)
        s.poll.heard("ready")
        runCurrent()
        assertEquals(1, s.syncs)
        assertEquals(CATCH_UP_SPREAD_MS / 4, s.poll.delay)
        after(CATCH_UP_SPREAD_MS / 4)
        assertEquals(2, s.syncs)
        s.poll.stop()
    }

    @Test
    fun offScreenTheClosedStreamIsNotPolledAndShownAgainItSyncsAtOnce() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        runCurrent()
        s.poll.down()
        s.poll.visible(false)
        assertNull(s.poll.delay)
        after(10 * 60_000)
        assertEquals(1, s.syncs)
        s.poll.visible(true)
        runCurrent()
        assertEquals(2, s.syncs)
        s.poll.stop()
    }

    @Test
    fun backOnlineItSyncsAndReconnectsAStreamGoneQuiet() = runTest {
        var t = 1L
        var reconnects = 0
        var syncs = 0
        val poll = SyncPoll(this, {
            syncs++
            true
        }, reconnect = { reconnects++ }, random = { 0.5 }, now = { t })
        poll.heard("ready")
        runCurrent()
        poll.online()
        runCurrent()
        assertEquals(2, syncs)
        assertEquals(0, reconnects)
        // The clock moved on while the phone slept (no timer ran).
        t += STALE_MS
        poll.online()
        runCurrent()
        assertEquals(1, reconnects)
        poll.stop()
    }

    // The app closing the stream (off screen) isn't a cut: back within a short while, the new
    // stream's `ready` catches up at once, not at a random moment as after a server's restart.
    // @feature:sync.live
    @Test
    fun aStreamTheAppClosedCatchesUpAtOnceWhenItComesBack() = runTest {
        val s = Setup(this, random = 0.25)
        s.poll.heard("ready")
        runCurrent()
        after(20_000)
        s.poll.closed()
        s.poll.visible(false)
        after(5_000)
        s.poll.visible(true)
        runCurrent()
        assertEquals(2, s.syncs)
        s.poll.heard("ready")
        runCurrent()
        assertEquals(3, s.syncs)
        s.poll.stop()
    }

    // One failed sync while the stream stays up: the server's pings (every 25 s) come before every
    // pause ends. A change waited on the phone until the next edit (8nq2R9Xq).
    // @feature:sync.live
    @Test
    fun theStreamsPingsDontPutARetryOffHoweverLongThePause() = runTest {
        // The longest pauses: 45 s, 90 s, 180 s.
        val s = Setup(this, random = 1.0)
        s.ok = false
        s.poll.heard("ready")
        runCurrent()
        assertEquals(1, s.syncs)
        var ping = 25_000L
        for (pause in BACKOFF_MS) {
            val before = s.syncs
            val due = testScheduler.currentTime + pause * 3 / 2
            while (ping < due) {
                after(ping - testScheduler.currentTime)
                assertEquals("not before its time", before, s.syncs)
                s.poll.heard("ping")
                ping += 25_000
            }
            after(due - testScheduler.currentTime)
            assertEquals("the retry after $pause ms", before + 1, s.syncs)
        }
        s.poll.stop()
    }

    // Neither does what else asks for the timer anew: the stream dropping, the app going off screen.
    @Test
    fun aDroppedStreamOrLeavingTheAppDoesntPutARetryOff() = runTest {
        val s = Setup(this)
        s.ok = false
        s.poll.heard("ready")
        runCurrent()
        after(20_000)
        s.poll.closed()
        s.poll.visible(false)
        after(BACKOFF_MS[0] - 20_000)
        assertEquals(2, s.syncs)
        s.poll.stop()
    }

    // @feature:sync.live
    @Test
    fun backOnlineASyncThatFailsIsSoonTriedAgainForAWhileThenWithTheUsualPauses() = runTest {
        val s = Setup(this)
        s.poll.heard("ready")
        runCurrent()
        s.ok = false
        s.poll.online()
        runCurrent()
        assertEquals(ONLINE_RETRY_MS, s.poll.delay)
        after(ONLINE_MS)
        assertEquals(2 + (ONLINE_MS / ONLINE_RETRY_MS).toInt(), s.syncs)
        // The server is down for long: no more of the quick ones, and the usual pauses from the first.
        for (pause in BACKOFF_MS) {
            assertEquals(pause, s.poll.delay)
            after(pause)
        }
        assertEquals(BACKOFF_MS[2], s.poll.delay)
        s.poll.stop()
    }

    // Back online, the stream connects again too: its catch-up, spread out after a short cut, doesn't
    // put the quick retry off, nor does the retry's pause put the catch-up off (8nq2R9Xq).
    // @feature:sync.live
    @Test
    fun aShortCutsCatchUpAndARetryRunAtTheEarlierOfTheTwo() = runTest {
        val s = Setup(this, random = 0.9)
        s.poll.heard("ready")
        runCurrent()
        s.poll.down()
        s.ok = false
        s.poll.online()
        runCurrent()
        val quick = s.poll.delay!!
        s.poll.heard("ready")
        assertEquals("the quick retry stays", quick, s.poll.delay)
        after(quick)
        assertEquals(3, s.syncs)
        s.poll.stop()

        val slow = Setup(this, random = 0.4)
        slow.poll.heard("ready")
        runCurrent()
        slow.ok = false
        slow.poll.run()
        runCurrent()
        assertEquals(BACKOFF_MS[0] * 9 / 10, slow.poll.delay)
        slow.poll.down()
        slow.poll.heard("ready")
        assertEquals("the catch-up comes first", CATCH_UP_SPREAD_MS * 4 / 10, slow.poll.delay)
        slow.poll.stop()
    }
}
