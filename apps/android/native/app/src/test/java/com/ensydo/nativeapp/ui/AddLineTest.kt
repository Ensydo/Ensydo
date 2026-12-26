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

    @Test
    fun whatsNewIsFoundInTheMiddleToo() {
        assertEquals("x", newIn("Pack", "Paxck"))
        assertEquals("a", newIn("aa", "aaa"))
        assertEquals("", newIn("aaa", "aa"))
        assertEquals("Pack", newIn("", "Pack"))
        assertEquals("", newIn("Pack", ""))
    }
}
