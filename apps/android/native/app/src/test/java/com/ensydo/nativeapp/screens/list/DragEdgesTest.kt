package com.ensydo.nativeapp.screens.list

import org.junit.Assert.assertEquals
import org.junit.Test

/** How fast a dragged row scrolls its page, by where the finger is. */
// @feature:tasks.drag-reorder
class DragEdgesTest {
    private val edges = DragEdges(top = 70f, bottom = 100f)

    @Test
    fun itScrollsFasterTheCloserToWhatFloatsThere() {
        // A page clear from its header at 60 to the bar at 700.
        fun at(y: Float) = edges.speed(y, 60f, 700f)
        assertEquals(0f, at(400f), 0f)
        assertEquals(0f, at(600f), 0f)
        assertEquals(0.5f, at(650f), 0.001f)
        assertEquals("on the bar, at its fastest", 1f, at(700f), 0f)
        assertEquals(1f, at(780f), 0f)
        assertEquals(0f, at(130f), 0f)
        assertEquals(-0.5f, at(95f), 0.001f)
        assertEquals("under the header, at its fastest", -1f, at(20f), 0f)
    }

    // A phone on its side: there's still a third where the list stands still.
    // @feature:tasks.drag-reorder
    @Test
    fun aLowWindowKeepsAMiddle() {
        val low = DragEdges(72f, 108f)
        assertEquals(0f, low.speed(75f, 0f, 150f), 0f)
        assertEquals(-1f, low.speed(0f, 0f, 150f), 0f)
        assertEquals(1f, low.speed(150f, 0f, 150f), 0f)
    }
}
