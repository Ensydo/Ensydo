package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Where the card may end while the keyboard comes and goes (px = 2, a window 1800 high). */
class CardKeyboardTest {
    // The new task's card dropped to the window's bottom on the keyboard's first pixel, then rode up with it.
    // @feature:tasks.add
    @Test
    fun theCardOnlyGoesUpAsTheKeyboardComes() {
        val ends = (0..700).map { cardBottomLimit(1800f, it.toFloat(), 2f) }
        assertEquals(1800f - 28f, ends.first(), 0f)
        assertTrue(ends.zipWithNext().all { (a, b) -> b <= a })
        // Up: 8 over it.
        assertEquals(1800f - 700f - 16f, ends.last(), 0f)
    }
}
