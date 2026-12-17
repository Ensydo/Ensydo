package com.ensydo.nativeapp.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The external calendars' wake-up (`CalendarOp::WakeAt`): one timer that calls [tick] with the
 * time at the moment the core asked for, so a calendar that falls due is fetched. Each [wakeAt]
 * replaces it, `null` cancels it. Only while the app is [shown]: no background work (no
 * WorkManager, no alarm), which keeps it off the battery; coming back on screen sends a `tick` of
 * its own, which fetches what fell due meanwhile. [clear] forgets it when the core goes. Called on
 * one thread (the main one).
 */
class CalendarWake(
    private val scope: CoroutineScope,
    private val now: () -> Long,
    private val tick: (Long) -> Unit,
) {
    private var at: Long? = null
    private var shown = true
    private var job: Job? = null

    /** When the core wants its next `tick` (ms); null: none is due. */
    fun wakeAt(at: Long?) {
        this.at = at
        arm()
    }

    /** The app came on screen or went off it. */
    fun shown(on: Boolean) {
        shown = on
        arm()
    }

    /** The core closed or was replaced: its wake-up goes with it. */
    fun clear() = wakeAt(null)

    private fun arm() {
        job?.cancel()
        job = null
        val at = at ?: return
        if (!shown) return
        job = scope.launch {
            delay((at - now()).coerceAtLeast(0))
            // Done: the core asks again for the next one.
            this@CalendarWake.at = null
            tick(now())
        }
    }
}
