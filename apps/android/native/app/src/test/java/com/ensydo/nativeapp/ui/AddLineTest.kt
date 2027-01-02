package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** What the field that adds on Enter makes of keys that come before it's drawn empty. */
class AddLineTest {
    private val line = AddLine()

    @Test
    fun keysBeforeItsDrawnAreTheNextOnes() {
        line.typed("Pack")
        assertEquals("Pack", line.take())
        line.typed("PackW")
        line.typed("PackWa")
        assertEquals("Wa", line.text)
        // Added too before anything was drawn.
        assertEquals("Wa", line.take())
        line.typed("PackWax")
        assertEquals("x", line.take())
    }

    @Test
    fun whatOnlyGoesBringsNothingBack() {
        line.typed("Pack")
        line.take()
        line.typed("Pac")
        assertEquals("", line.take())
        // Still the same: nothing taken, nothing drawn.
        line.typed("Pa")
        assertEquals("", line.take())
    }

    @Test
    fun onceDrawnTheSameTextMayBeTypedAgain() {
        line.typed("Pack")
        line.take()
        line.drawn()
        line.typed("Pack")
        assertEquals("Pack", line.take())
    }

    @Test
    fun aLineBreakIsASpace() {
        line.typed("Pack\nthe bag")
        assertEquals("Pack the bag", line.take())
    }

    // Enter sent as a line break (5o1XdPt2): told from a paste, also before the field is drawn empty.
    @Test
    fun aTypedLineBreakIsEnter() {
        assertEquals(false, line.entered("Pack"))
        assertEquals(true, line.entered("Pack\n"))
        assertEquals("Pack", line.take())
        assertEquals(false, line.entered("PackWax"))
        assertEquals(true, line.entered("PackWax\n"))
        assertEquals("Wax", line.take())
        line.drawn()
        assertEquals(false, line.entered("Jam\nButter\n"))
        assertEquals("Jam Butter ", line.take())
    }

    @Test
    fun whatsNewIsFoundInTheMiddleToo() {
        assertEquals("x", newIn("Pack", "Paxck"))
        assertEquals("a", newIn("aa", "aaa"))
        assertEquals("", newIn("aaa", "aa"))
        assertEquals("Pack", newIn("", "Pack"))
        assertEquals("", newIn("Pack", ""))
    }
}
