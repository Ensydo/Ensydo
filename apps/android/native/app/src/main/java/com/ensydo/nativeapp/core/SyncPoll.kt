package com.ensydo.nativeapp.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * When the app syncs on its own, besides its own edits: the web's `SyncPoll`
 * (apps/web/src/lib/app/sync-poll.ts), with the same timing. The server's event stream
 * ([SyncStream]) says "sync" when another device pushed, so while it's up nothing is polled.
 * Polling (with a growing pause) is only the fallback: while the stream is down, and after a sync
 * that failed (offline, a server error, the first sync of a cold start), until one works. Nothing
 * may be missed across a dropped stream, so every (re)connect syncs once to catch up, and so does
 * the app coming back on screen or online. After a short cut (a server restart) the catch-up
 * waits a random 0–30 s, so apps cut by the same deploy don't all come back in the same second;
 * every pause is spread ±50 % for the same reason.
 *
 * Off screen the app closes its stream (no radio kept awake for a screen nobody sees) and doesn't
 * poll, only retries; shown again it syncs at once. So the web's "hidden" pulls held for a minute
 * have no counterpart here: no "sync" event comes while it's off screen.
 *
 * All on [scope]'s thread (the main one): [sync] only sends the core its event and waits.
 */
class SyncPoll(
    private val scope: CoroutineScope,
    /** Syncs; false when it failed. */
    private val sync: suspend () -> Boolean,
    /** The stream went quiet: drop it and connect anew. */
    private val reconnect: () -> Unit = {},
    /** In [0, 1). */
    private val random: () -> Double = Math::random,
    /** The time, ms, on a clock nobody sets: a phone back online often corrects its own, which would move a retry. */
    private val now: () -> Long,
    /** The running sync's request the server hasn't answered yet, if it may be given up. */
    private val unanswered: () -> Unanswered? = { null },
    /** Where a request is given up: closing a connection isn't the main thread's. */
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    /** The stream is connected and has been heard from lately. */
    var live = false
        private set
    private var lastHeard = 0L
    private var visible = true

    /** Failed syncs in a row, without the quick ones right after coming back online: the next usual pause. */
    private var failures = 0

    /** When the sync after a failed one runs: set once, as the sync fails, so the stream's pings don't put it off; null: the last one worked. */
    private var retryAt: Long? = null

    /** When the device was last back online; null: not since the poll started. */
    private var onlineAt: Long? = null

    /** Polls in a row while the stream was down. */
    private var polls = 0
    private var running: Job? = null
    private var again = false

    /** The network came back while a sync ran: that one may fail on the old network, the next at once. */
    private var backOnline = false

    /** The request that hung as the network came back, and the wait before it's given up. */
    private var hung: Unanswered? = null
    private var givingUp: Job? = null
    private var stopped = false
    private var timer: Job? = null

    /** When the spread-out catch-up after a short cut runs; null: none waiting. */
    private var catchUpAt: Long? = null

    /** The next timer's delay in ms, null without one (for tests). */
    var delay: Long? = null
        private set

    /** Something the stream sent: [READY] (it connected), [SYNC] (another device pushed) or [PING]. */
    fun heard(event: String) {
        val last = lastHeard
        lastHeard = now()
        if (!live) {
            live = true
            polls = 0
        }
        when {
            // A (re)connect: what was pushed while it was down (or before it first came up, while
            // the start's sync ran) only shows up with a sync. After a short cut it waits a little.
            event == READY && last > 0 && lastHeard - last < SHORT_CUT_MS -> {
                if (catchUpAt == null) catchUpAt = lastHeard + floor(random() * CATCH_UP_SPREAD_MS).toLong()
                schedule()
            }
            event == READY || event == SYNC -> run()
            else -> schedule()
        }
    }

    /** The stream dropped (it reconnects by itself), or the app closed it. */
    fun down() {
        if (!live) return
        live = false
        schedule()
    }

    /**
     * The app closed the stream (off screen): not a cut, so the next one's `ready` catches up at
     * once instead of waiting as after a server's restart.
     */
    fun closed() {
        lastHeard = 0
        down()
    }

    /** The app came on screen (sync to catch up) or went off it (then only retries run). */
    fun visible(shown: Boolean) {
        visible = shown
        if (!shown) return schedule()
        if (live && now() - lastHeard >= STALE_MS) stale()
        run()
    }

    /** Back online: the stream may have died with the old network. */
    fun online() {
        if (live && now() - lastHeard >= STALE_MS) stale()
        onlineAt = now()
        failures = 0
        backOnline = running != null
        if (running != null) giveUpSoon()
        run()
    }

    /**
     * What was asked over the lost network may never be answered, and the sync would wait a minute for it: that
     * one request (not what the sync asks after it) is given up, unless its answer begins in [ONLINE_ANSWER_MS].
     */
    private fun giveUpSoon() {
        val request = unanswered() ?: return
        if (request === hung) return
        hung = request
        givingUp?.cancel()
        givingUp = scope.launch {
            delay(ONLINE_ANSWER_MS)
            // Asked again: answered meanwhile, or the account changes now.
            if (unanswered() === request) withContext(io) { request.cut() }
        }
    }

    /** A sync failed outside the poll (the unlock of a cold start): retry it like a failed one. */
    fun failed() {
        if (stopped || running != null) return
        failure()
        schedule()
    }

    /** Syncs now; one asked for while another runs follows it, once. */
    fun run() {
        if (stopped) return
        if (running != null) {
            again = true
            return
        }
        timer?.cancel()
        timer = null
        delay = null
        catchUpAt = null
        // Cleared here, not in the job: what asks for another sync before the job starts (a
        // "sync" event right after "ready") still gets it.
        again = false
        backOnline = false
        // Started once it's [running]: on an immediate dispatcher a sync that doesn't suspend
        // would end (and its `finally` run) before the assignment, which then kept a finished job.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                while (true) {
                    // This sync catches up too.
                    catchUpAt = null
                    val ok = try {
                        sync()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        false
                    }
                    if (ok) {
                        failures = 0
                        retryAt = null
                    } else {
                        failure()
                    }
                    if (!again || stopped || (!ok && !backOnline)) break
                    again = false
                    backOnline = false
                }
            } finally {
                if (running === coroutineContext[Job]) {
                    running = null
                    schedule()
                }
            }
        }
        running = job
        job.start()
    }

    fun stop() {
        stopped = true
        timer?.cancel()
        timer = null
        running?.cancel()
        givingUp?.cancel()
        delay = null
    }

    private fun stale() {
        live = false
        reconnect()
    }

    /**
     * The one timer: the catch-up after a short cut, a retry, a poll while the stream is down, or
     * the watch on a live stream. Off screen: no polls and no watch, only the catch-up and retries.
     */
    private fun schedule() {
        timer?.cancel()
        timer = null
        delay = null
        if (stopped || running != null) return
        val at = now()
        // Both waiting: one sync does for both, at the earlier time.
        val due = listOfNotNull(catchUpAt, retryAt).minOrNull()
        val (wait, poll) = when {
            due != null -> max(0, due - at) to true
            !visible -> return
            !live -> step(polls) to true
            else -> max(0, lastHeard + STALE_MS - at) to false
        }
        delay = wait
        timer = scope.launch {
            delay(wait)
            timer = null
            this@SyncPoll.delay = null
            when {
                poll -> {
                    if (!live && visible) polls++
                    run()
                }
                now() - lastHeard >= STALE_MS -> {
                    // Silence: poll from now on until the stream is heard from again.
                    stale()
                    run()
                }
                else -> schedule()
            }
        }
    }

    /** A sync failed: when the next one runs. */
    private fun failure() {
        val at = now()
        val back = onlineAt
        retryAt = at + if (back != null && at - back < ONLINE_MS) spread(ONLINE_RETRY_MS) else step(failures++)
    }

    private fun step(n: Int): Long = spread(BACKOFF_MS[min(n, BACKOFF_MS.size - 1)])

    private fun spread(ms: Long): Long = (ms * (0.5 + random())).roundToLong()

    companion object {
        /** Pauses between polls while the stream is down, and between retries after a failed sync (the web's). */
        val BACKOFF_MS = longArrayOf(30_000, 60_000, 120_000)

        /**
         * Right after coming back online the first requests often still fail (Android says so
         * before the network carries anything): those syncs are tried again after this, for [ONLINE_MS].
         */
        const val ONLINE_RETRY_MS = 3_000L
        const val ONLINE_MS = 30_000L

        /** Back online, how long a request from before may still wait for its answer to begin. */
        const val ONLINE_ANSWER_MS = 3_000L

        /** The server pings every 25 s: nothing heard for this long means the stream died silently. */
        const val STALE_MS = 60_000L

        /** Heard from up to this long before a reconnect: a short cut, whose catch-up is spread out. */
        const val SHORT_CUT_MS = 120_000L

        /** The longest wait for the catch-up after a short cut. */
        const val CATCH_UP_SPREAD_MS = 30_000L

        const val READY = "ready"
        const val SYNC = "sync"
        const val PING = "ping"
    }
}
