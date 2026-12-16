package com.ensydo.nativeapp.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * When the app syncs on its own, besides its own edits: the web's `SyncPoll`
 * (apps/web/src/lib/app/sync-poll.ts), with the same timing, without its event stream (this app
 * has none yet, so it's always the web's "stream down" case). It polls with a growing pause
 * while the app is on screen, and retries a sync that failed (offline, a server error, the first
 * sync of a cold start) with the same pauses until one works. Shown again or back online, it
 * syncs at once. Off screen it doesn't poll, only retries. Every pause is spread ±50 %, so apps
 * cut off by the same server restart don't all come back in the same second.
 *
 * All on [scope]'s thread (the main one): [sync] only sends the core its event and waits.
 */
class SyncPoll(
    private val scope: CoroutineScope,
    /** Syncs; false when it failed. */
    private val sync: suspend () -> Boolean,
    /** In [0, 1). */
    private val random: () -> Double = Math::random,
) {
    private var visible = true

    /** Failed syncs in a row. */
    private var failures = 0

    /** Polls in a row. */
    private var polls = 0
    private var running: Job? = null
    private var again = false
    private var stopped = false
    private var timer: Job? = null

    /** The next timer's delay in ms, null without one (for tests). */
    var delay: Long? = null
        private set

    /** The app came on screen (sync to catch up) or went off it (then only retries run). */
    fun visible(shown: Boolean) {
        visible = shown
        if (shown) run() else schedule()
    }

    /** Back online. */
    fun online() = run()

    /** A sync failed outside the poll (the unlock of a cold start): retry it like a failed one. */
    fun failed() {
        if (stopped || running != null) return
        failures++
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
        // Started once it's [running]: on an immediate dispatcher a sync that doesn't suspend
        // would end (and its `finally` run) before the assignment, which then kept a finished job.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                do {
                    again = false
                    val ok = try {
                        sync()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        false
                    }
                    failures = if (ok) 0 else failures + 1
                } while (again && !stopped && failures == 0)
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
        delay = null
    }

    /** The one timer: a retry after a failure, else (on screen) the next poll. */
    private fun schedule() {
        timer?.cancel()
        timer = null
        delay = null
        if (stopped || running != null) return
        val wait = when {
            failures > 0 -> step(failures - 1)
            visible -> step(polls)
            else -> return
        }
        delay = wait
        timer = scope.launch {
            delay(wait)
            timer = null
            this@SyncPoll.delay = null
            if (visible) polls++
            run()
        }
    }

    private fun step(n: Int): Long = (BACKOFF_MS[min(n, BACKOFF_MS.size - 1)] * (0.5 + random())).roundToLong()

    companion object {
        /** Pauses between polls, and between retries after a failed sync (the web's). */
        val BACKOFF_MS = longArrayOf(30_000, 60_000, 120_000)
    }
}
