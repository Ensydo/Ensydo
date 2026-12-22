package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import com.ensydo.nativeapp.screens.list.PartHead
import org.junit.Assert.assertNull
import org.junit.Test

/** + dragged into a list: its task goes right above or below the row the finger is at. */
class PlusDropTest {
    private val rows = mapOf(
        "a" to Rect(0f, 100f, 400f, 150f),
        "b" to Rect(0f, 150f, 400f, 200f),
        "c" to Rect(0f, 260f, 400f, 310f),
    )

    // @feature:tasks.add-drag-plus
    @Test
    fun aboveARowsMiddleIsBeforeItBelowIsAfter() {
        assertEquals(PlusDrop(PlusSpot.Next(Beside("b", before = true)), 150f, 0f, 400f), plusDropAt(rows, Offset(50f, 160f)))
        assertEquals(PlusDrop(PlusSpot.Next(Beside("b", before = false)), 200f, 0f, 400f), plusDropAt(rows, Offset(50f, 190f)))
        // Between rows: beside the nearest; past the last: after it; above the first: before it.
        assertEquals(Beside("c", before = true), plusDropAt(rows, Offset(50f, 250f))?.beside)
        assertEquals(Beside("b", before = false), plusDropAt(rows, Offset(50f, 210f))?.beside)
        assertEquals(Beside("c", before = false), plusDropAt(rows, Offset(50f, 600f))?.beside)
        assertEquals(Beside("a", before = true), plusDropAt(rows, Offset(50f, 10f))?.beside)
        assertNull(plusDropAt(emptyMap(), Offset(50f, 10f)))
    }

    /** Onto a section's heading (empty or folded too) or Pinned's: in that group; an empty list: at its end. */
    // @feature:tasks.add-drag-plus
    @Test
    fun ontoAHeadingItGoesInItsGroup() {
        val heads = mapOf<PlusSpot, Rect>(
            PlusSpot.Pinned to Rect(0f, 40f, 400f, 90f),
            PlusSpot.Section("s1") to Rect(0f, 210f, 400f, 255f),
            PlusSpot.Section("empty") to Rect(0f, 320f, 400f, 360f),
        )
        val onPinned = plusDropAt(rows, Offset(50f, 60f), heads)
        assertEquals(PlusSpot.Pinned, onPinned?.spot)
        assertEquals(Rect(0f, 40f, 400f, 90f), onPinned?.box)
        assertNull(onPinned?.beside)
        assertEquals(PlusSpot.Section("s1"), plusDropAt(rows, Offset(50f, 230f), heads)?.spot)
        assertEquals(PlusSpot.Section("empty"), plusDropAt(rows, Offset(50f, 600f), heads)?.spot)
        // Nearer a row than a heading: beside the row, no box lit.
        val byRow = plusDropAt(rows, Offset(50f, 120f), heads)
        assertEquals(Beside("a", before = true), byRow?.beside)
        assertNull(byRow?.box)
        // An empty list: anywhere is its end.
        assertEquals(PlusSpot.End, plusDropAt(emptyMap(), Offset(50f, 900f), mapOf(PlusSpot.End to Rect(0f, 100f, 400f, 500f)))?.spot)
    }

    /** What each spot opens: the card the add places there (the core's `Place`). */
    // @feature:tasks.add-drag-plus
    @Test
    fun eachSpotOpensItsCard() {
        assertEquals(Beside("a", before = false), cardAt(PlusSpot.Next(Beside("a", before = false))).beside)
        assertEquals("s1", cardAt(PlusSpot.Section("s1")).section)
        val pinned = cardAt(PlusSpot.Pinned)
        assertEquals(true, pinned.pinned)
        assertNull(pinned.section)
        val end = cardAt(PlusSpot.End)
        assertEquals(false, end.pinned)
        assertNull(end.section)
        assertNull(end.beside)
        assertEquals(PlusSpot.Section("s"), plusSpotOf(PartHead.Section("s", "Doing", plus = true)))
        // With rows shown, a section's heading takes no + (the core's), unless it's folded.
        assertNull(plusSpotOf(PartHead.Section("s", "Doing")))
        assertEquals(PlusSpot.Section("s"), plusSpotOf(PartHead.Section("s", "Doing"), folded = true))
        assertEquals(PlusSpot.Pinned, plusSpotOf(PartHead.Pinned))
        assertNull(plusSpotOf(PartHead.Completed))
        assertNull(plusSpotOf(null))
    }
}
