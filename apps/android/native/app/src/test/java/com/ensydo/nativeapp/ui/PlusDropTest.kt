package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** + dragged into a list: where the rows part for it, and the card each spot opens. */
class PlusDropTest {
    private val rows = mapOf(
        "a" to Rect(0f, 100f, 400f, 150f),
        "b" to Rect(0f, 150f, 400f, 200f),
        "c" to Rect(0f, 260f, 400f, 310f),
    )

    private fun at(y: Float, heads: Map<PlusSpot, Rect> = emptyMap()) = plusSpotAt(plusSpots(rows, heads), y)
    private fun next(id: String, before: Boolean) = PlusSpot.Next(Beside(id, before))

    // @feature:tasks.add-drag-plus
    @Test
    fun aboveARowsMiddleIsBeforeItBelowIsAfter() {
        assertEquals(next("a", true), at(110f))
        assertEquals(next("b", false), at(190f))
        // Between rows: at the nearest edge; past the last: after it; above the first: before it.
        assertEquals(next("c", true), at(250f))
        assertEquals(next("b", false), at(210f))
        assertEquals(next("c", false), at(600f))
        assertEquals(next("a", true), at(10f))
        assertNull(plusSpotAt(emptyMap(), 10f))
    }

    /** Among routines side by side, the cell under the finger; a row of tasks nearer by takes a task. */
    // @feature:tasks.add-drag-plus
    @Test
    fun amongRoutinesSideBySideItsTheCellUnderTheFinger() {
        fun spot(id: String) = PlusSpot.Routine(RoutineSpot.Beside(id, before = true), across = true)
        val cells = mapOf(spot("a") to PlusCell(Rect(0f, 100f, 80f, 180f)), spot("b") to PlusCell(Rect(90f, 100f, 170f, 180f)), spot("c") to PlusCell(Rect(0f, 200f, 80f, 280f)))
        fun at(x: Float, y: Float, other: Float = Float.POSITIVE_INFINITY) = plusCellAt(cells, Offset(x, y), other, 0f, 1000f)
        assertEquals(spot("a"), at(20f, 140f))
        assertEquals(spot("b"), at(110f, 140f))
        assertEquals("past the last one of its row", spot("b"), at(400f, 140f))
        assertEquals(spot("c"), at(400f, 240f))
        assertEquals("inside, whatever else is near", spot("a"), at(20f, 178f, other = 1f))
        assertNull("a task's spot is nearer", at(20f, 300f, other = 5f))
        assertEquals(spot("c"), at(20f, 300f, other = 50f))
        assertNull("scrolled away", plusCellAt(cells, Offset(20f, 140f), Float.POSITIVE_INFINITY, 400f, 1000f))
    }

    /** A new task goes below a task's subtasks: the rows part there, not between them. */
    // @feature:tasks.add-drag-plus
    @Test
    fun belowATaskIsBelowItsSubtasks() {
        val subs = mapOf("c1" to Rect(24f, 310f, 400f, 360f), "c2" to Rect(24f, 360f, 400f, 410f))
        val spots = plusSpots(rows, subs = subs)
        assertEquals(410f, spots.getValue(next("c", false)))
        assertEquals(150f, spots.getValue(next("a", false)))
        assertEquals(next("c", false), plusSpotAt(spots, 380f))
    }

    /** What the header covers takes nothing while something in sight does. */
    @Test
    fun spotsUnderTheHeaderDontCount() {
        val spots = plusSpots(rows)
        assertEquals(150f, spots.getValue(plusSpotAt(spots, 90f, top = 120f)!!))
        assertEquals(next("a", true), plusSpotAt(spots, 90f, top = 900f))
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun ontoAHeadingItGoesInItsGroup() {
        val heads = mapOf<PlusSpot, Rect>(PlusSpot.Pinned to Rect(0f, 90f, 400f, 90f), PlusSpot.Section("empty") to Rect(0f, 320f, 400f, 360f))
        assertEquals(PlusSpot.Pinned, at(60f, heads))
        assertEquals(PlusSpot.Section("empty"), at(600f, heads))
        assertEquals(next("c", false), at(315f, heads))
        assertEquals(PlusSpot.End, plusSpotAt(plusSpots(emptyMap(), mapOf(PlusSpot.End to Rect(0f, 100f, 400f, 100f))), 900f))
    }

    /** What each spot opens: the card the add places there (the core's `Place`), a note's on New note. */
    // @feature:tasks.add-drag-plus
    @Test
    fun eachSpotOpensItsCard() {
        assertEquals(Beside("a", before = false), cardAt(next("a", false)).beside)
        assertEquals("s1", cardAt(PlusSpot.Section("s1")).section)
        val pinned = cardAt(PlusSpot.Pinned)
        assertTrue(pinned.pinned)
        assertNull(pinned.section)
        val end = cardAt(PlusSpot.End)
        assertEquals(false, end.pinned || end.note)
        assertNull(end.section)
        assertNull(end.beside)
        for (spot in listOf(next("a", true), PlusSpot.Section("s1"), PlusSpot.Pinned, PlusSpot.End)) assertTrue("$spot", cardAt(spot, note = true).note)
        assertEquals(PlusSpot.Section("s"), plusSpotOf(PartHead.Section("s", "Doing", plus = true)))
        // With rows shown, a heading takes no + (they do), unless it's folded.
        assertNull(plusSpotOf(PartHead.Section("s", "Doing")))
        assertEquals(PlusSpot.Section("s"), plusSpotOf(PartHead.Section("s", "Doing"), folded = true))
        assertNull(plusSpotOf(PartHead.Pinned))
        assertEquals(PlusSpot.Pinned, plusSpotOf(PartHead.Pinned, folded = true))
        assertNull(plusSpotOf(PartHead.Completed))
        assertNull(plusSpotOf(null))
        val group = PlusGroup("later")
        assertEquals(group, cardAt(next("a", false), groups = mapOf("a" to group)).beside?.group)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun theHeadingSaysTheGroup() {
        assertEquals(PlusGroup("all"), plusGroupOf(null))
        assertEquals(PlusGroup("pinned"), plusGroupOf(PartHead.Pinned))
        assertEquals(PlusGroup("list", listId = "l1"), plusGroupOf(PartHead.Group("list", null, 0, 0, null, "Work", "l1")))
        assertNull(plusGroupOf(PartHead.Completed))
        assertNull(plusGroupOf(PartHead.Group("earlier", null, 0, 0, null, null)))
    }
}
