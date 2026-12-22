package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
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
        assertEquals(PlusDrop(Beside("b", before = true), 150f, 0f, 400f), plusDropAt(rows, Offset(50f, 160f)))
        assertEquals(PlusDrop(Beside("b", before = false), 200f, 0f, 400f), plusDropAt(rows, Offset(50f, 190f)))
        // Between rows: beside the nearest; past the last: after it; above the first: before it.
        assertEquals(Beside("c", before = true), plusDropAt(rows, Offset(50f, 250f))?.beside)
        assertEquals(Beside("b", before = false), plusDropAt(rows, Offset(50f, 210f))?.beside)
        assertEquals(Beside("c", before = false), plusDropAt(rows, Offset(50f, 600f))?.beside)
        assertEquals(Beside("a", before = true), plusDropAt(rows, Offset(50f, 10f))?.beside)
        assertNull(plusDropAt(emptyMap(), Offset(50f, 10f)))
    }
}
