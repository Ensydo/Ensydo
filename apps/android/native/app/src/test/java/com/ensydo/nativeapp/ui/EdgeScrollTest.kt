package com.ensydo.nativeapp.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A sliding finger at a card's edge scrolls it (N9Q2ikU0). */
class EdgeScrollTest : NotesComposeTest() {
    private val picks = PickRegistry()
    private val scroll = ScrollState(0)

    private fun rows() {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            Box(Modifier.padding(top = 100.dp)) {
                Column(Modifier.testTag("box").fillMaxWidth().height(200.dp).edgeScroll(picks, scroll).verticalScroll(scroll)) {
                    for (i in 0 until 20) Box(Modifier.fillMaxWidth().height(40.dp).pickable(picks, "row$i"))
                }
            }
        }
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
    }

    private fun box(): Rect = rule.onNodeWithTag("box").fetchSemanticsNode().boundsInRoot

    private fun finger(p: Offset?) {
        rule.runOnUiThread { if (p == null) picks.rest() else picks.slide(p) { picks.lit = picks.at(it) } }
        rule.waitForIdle()
    }

    private fun rest(ms: Long) {
        rule.mainClock.advanceTimeBy(ms)
        rule.waitForIdle()
    }

    // @feature:views.phone-bar-edge-scroll
    @Test
    fun restingAtTheBottomEdgeScrollsToTheLastRowAndLightsWhatComesUnderIt() {
        rows()
        val box = box()
        finger(Offset(box.center.x, box.bottom - 4f))
        assertEquals("row4", picks.lit)
        rest(500)
        assertTrue("${scroll.value}", scroll.value in 1 until scroll.maxValue)
        assertTrue(picks.lit != "row4")
        rest(5000)
        assertEquals(scroll.maxValue, scroll.value)
        assertEquals("row19", picks.lit)
        // The top edge brings the first ones back.
        finger(Offset(box.center.x, box.top + 4f))
        rest(5000)
        assertEquals(0, scroll.value)
        assertEquals("row0", picks.lit)
    }

    // @feature:views.phone-bar-edge-scroll
    @Test
    fun itStopsOffTheEdgeAndWhenTheFingerLifts() {
        rows()
        val box = box()
        finger(Offset(box.center.x, box.bottom - 4f))
        rest(300)
        finger(box.center)
        rest(100)
        val off = scroll.value
        rest(500)
        assertEquals(off, scroll.value)
        finger(Offset(box.center.x, box.bottom - 4f))
        rest(300)
        assertTrue(scroll.value > off)
        finger(null)
        rest(100)
        val lifted = scroll.value
        rest(500)
        assertEquals(lifted, scroll.value)
    }

    // Browse runs on under the bar: its bottom edge is the bar's top, and the held button is no edge.
    // @feature:views.phone-bar-edge-scroll
    @Test
    fun theBarsTopIsTheEdgeOfWhatItCovers() {
        val one = Density(1f)
        val box = Rect(0f, 300f, 400f, 900f)
        val bar = Rect(0f, 800f, 400f, 900f)
        assertEquals(1, edgeWay(780f, box, bar, one))
        assertEquals(0, edgeWay(850f, box, bar, one))
        assertEquals(0, edgeWay(850f, box, Rect.Zero, one))
        assertEquals(1, edgeWay(890f, box, Rect.Zero, one))
        assertEquals(-1, edgeWay(280f, box, bar, one))
        assertEquals(0, edgeWay(200f, box, bar, one))
        assertEquals(0, edgeWay(10f, Rect.Zero, bar, one))
    }
}
