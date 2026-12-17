package com.ensydo.nativeapp.core

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** The calendars' wake-up: one timer, replaced, cancelled, and only while the app is shown. */
// @feature:calendars.events-in-today
@OptIn(ExperimentalCoroutinesApi::class)
class CalendarWakeTest {
    private fun TestScope.wake(ticks: MutableList<Long>) = CalendarWake(backgroundScope, { testScheduler.currentTime }) { ticks += it }

    private fun TestScope.after(ms: Long) {
        advanceTimeBy(ms)
        runCurrent()
    }

    @Test
    fun ticksOnceAtTheTimeAsked() = runTest {
        val ticks = mutableListOf<Long>()
        val w = wake(ticks)
        w.wakeAt(1_000)
        after(999)
        assertEquals(emptyList<Long>(), ticks)
        after(1)
        assertEquals(listOf(1_000L), ticks)
        // Once: off screen and back doesn't tick it again.
        w.shown(false)
        w.shown(true)
        after(10_000)
        assertEquals(listOf(1_000L), ticks)
    }

    @Test
    fun aNewTimeReplacesTheOldAndNullCancels() = runTest {
        val ticks = mutableListOf<Long>()
        val w = wake(ticks)
        w.wakeAt(1_000)
        w.wakeAt(3_000)
        after(2_000)
        assertEquals(emptyList<Long>(), ticks)
        after(1_000)
        assertEquals(listOf(3_000L), ticks)
        w.wakeAt(5_000)
        w.wakeAt(null)
        after(10_000)
        assertEquals(listOf(3_000L), ticks)
        // A time already past ticks at once.
        w.wakeAt(1)
        runCurrent()
        assertEquals(listOf(3_000L, 13_000L), ticks)
    }

    @Test
    fun onlyWhileShownAndClearedWithTheCore() = runTest {
        val ticks = mutableListOf<Long>()
        val w = wake(ticks)
        w.wakeAt(1_000)
        w.shown(false)
        after(5_000)
        assertEquals(emptyList<Long>(), ticks)
        // Back on screen: the time asked has passed, so at once.
        w.shown(true)
        runCurrent()
        assertEquals(listOf(5_000L), ticks)
        w.wakeAt(8_000)
        w.clear()
        w.shown(false)
        w.shown(true)
        after(10_000)
        assertEquals(listOf(5_000L), ticks)
    }
}
