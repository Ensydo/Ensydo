package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The swipe's decisions (the web's lib/swipe.ts), without a screen. */
class SwipeTrackerTest {
    private fun tracker(right: Boolean = true, left: Boolean = false, trigger: Float = 100f) =
        SwipeTracker(trigger, 10f) { if (it == SwipeSide.Right) right else left }

    @Test
    fun stays_undecided_under_the_slop() {
        val t = tracker()
        assertEquals(SwipeTracker.Move(), t.move(9f, 0f))
        assertFalse(t.horizontal)
    }

    @Test
    fun a_small_sideways_drift_stays_a_tap() {
        val t = tracker()
        // A jittery tap (a few dp either way) neither follows nor cancels, so the tap still opens.
        assertEquals(SwipeTracker.Move(), t.move(6f, 4f))
        assertEquals(SwipeTracker.Move(), t.move(-8f, 9f))
        assertFalse(t.horizontal)
    }

    @Test
    fun a_mostly_vertical_move_hands_the_touch_back() {
        val t = tracker()
        assertTrue(t.move(5f, 12f).cancel)
    }

    @Test
    fun horizontal_needs_one_and_a_half_times_the_vertical() {
        val t = tracker()
        // 12 across, 10 down: not yet (12 < 15), and not cancelled (|dy| is not over the slop).
        assertEquals(SwipeTracker.Move(), t.move(12f, 10f))
        val m = t.move(30f, 10f)
        assertTrue(m.follow)
        assertTrue(t.horizontal)
    }

    @Test
    fun once_horizontal_a_vertical_drift_does_not_cancel() {
        val t = tracker()
        t.move(20f, 0f)
        assertFalse(t.move(40f, 60f).cancel)
    }

    @Test
    fun an_enabled_direction_follows_the_finger() {
        val t = tracker()
        t.move(40f, 0f)
        assertEquals(40f, t.shown, 0f)
    }

    @Test
    fun a_direction_without_an_action_moves_at_a_sixth() {
        val t = tracker()
        t.move(-60f, 0f)
        assertEquals(-10f, t.shown, 0.001f)
    }

    @Test
    fun it_arms_and_ticks_each_time_the_trigger_is_crossed_either_way() {
        val t = tracker()
        assertFalse(t.move(50f, 0f).tick)
        assertTrue(t.move(100f, 0f).tick)
        assertTrue(t.armed)
        // Beyond it: no new click.
        assertFalse(t.move(130f, 0f).tick)
        // Back under it: a click again.
        assertTrue(t.move(80f, 0f).tick)
        assertFalse(t.armed)
    }

    @Test
    fun no_tick_where_there_is_no_action() {
        val t = tracker()
        // 6 x 120 = 720 px of finger would be 120 shown: past the trigger, but nothing to act on.
        assertFalse(t.move(-720f, 0f).tick)
    }

    @Test
    fun letting_go_past_the_trigger_acts_by_distance_only() {
        val t = tracker()
        t.move(99f, 0f)
        assertNull(t.release())
        val u = tracker()
        u.move(100f, 0f)
        assertEquals(SwipeSide.Right, u.release())
    }

    @Test
    fun letting_go_in_a_direction_without_an_action_does_nothing() {
        val t = tracker()
        t.move(-900f, 0f)
        assertNull(t.release())
    }

    @Test
    fun a_touch_that_never_went_horizontal_does_nothing_on_release() {
        assertNull(tracker().release())
    }

    @Test
    fun the_trigger_is_110_dp_or_35_percent_of_the_row() {
        assertEquals(110f, SwipeTracker.trigger(1000f, 110f), 0f)
        assertEquals(70f, SwipeTracker.trigger(200f, 110f), 0.001f)
    }
}
