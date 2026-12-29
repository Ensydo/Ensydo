package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A task dragged onto another list through Browse (the web's drop on a sidebar list). */
class ListDropTest {
    private val picks = PickRegistry()
    private val moves = mutableListOf<Pair<String, String>>()
    private val todays = mutableListOf<String>()
    private var opened = 0
    private var closed = 0
    private val drop = ListDrop(picks).apply {
        browseSlot = Rect(100f, 900f, 200f, 960f)
        inbox = { "inbox" }
        current = { "work" }
        onOpen = { opened++ }
        onClose = { closed++ }
        onMove = { t, l -> moves += t to l }
        onToday = { t -> todays += t }
        picks.rects["place:today"] = Rect(0f, 50f, 300f, 94f)
        picks.rects["place:upcoming"] = Rect(0f, 300f, 300f, 344f)
        picks.rects["place:inbox"] = Rect(0f, 100f, 300f, 144f)
        picks.rects["list:work"] = Rect(0f, 150f, 300f, 194f)
        picks.rects["list:home"] = Rect(0f, 200f, 300f, 244f)
        picks.rects["tool:new-list"] = Rect(0f, 250f, 300f, 294f)
    }

    // @feature:tasks.move
    @Test
    fun onBrowsesButtonTheFingerIsOffTheList() {
        drop.start("t1")
        assertFalse(drop.move(Offset(150f, 500f)))
        assertTrue(drop.move(Offset(150f, 930f)))
        assertTrue(drop.onSlot)
        assertFalse(drop.move(Offset(150f, 500f)))
        assertFalse(drop.onSlot)
    }

    /**
     * Browse is a sheet over the bar: once it opens under the finger still on its button, the list
     * row under that finger isn't lit, so letting go there moves nothing; above the bar it is.
     */
    // @feature:tasks.move
    @Test
    fun theRowUnderTheBrowseButtonTakesNoDrop() {
        picks.rects["list:garden"] = Rect(0f, 900f, 300f, 944f)
        picks.guard = Rect(0f, 880f, 400f, 1000f)
        drop.start("t1")
        drop.move(Offset(150f, 930f))
        drop.open()
        drop.move(Offset(152f, 925f))
        assertNull(drop.lit)
        drop.move(Offset(150f, 220f))
        assertEquals("list:home", drop.lit)
        drop.move(Offset(150f, 930f))
        assertNull(drop.lit)
        assertFalse(drop.end(dropped = true))
        assertTrue(moves.isEmpty())
    }

    /** In a wide window Browse has a column of its own: its lists take a task straight from the list, and the list takes it again beside them. */
    // @feature:tasks.move
    @Test
    fun aListInBrowsesOwnColumnTakesItWithoutOpeningBrowse() {
        drop.browseSlot = Rect.Zero
        drop.columnEnd = 300f
        drop.start("t1")
        assertFalse(drop.move(Offset(500f, 220f)))
        assertTrue(drop.move(Offset(150f, 220f)))
        assertEquals("list:home", drop.lit)
        assertFalse(drop.move(Offset(500f, 220f)))
        assertNull(drop.lit)
        drop.move(Offset(150f, 220f))
        assertTrue(drop.end(dropped = true))
        assertEquals(listOf("t1" to "home"), moves)
        assertEquals(0, opened)
    }

    /** From an option of Quick edit straight into Browse's column: it only moves. */
    // @feature:tasks.move
    @Test
    fun overBrowsesColumnQuickEditLetsGo() {
        drop.browseSlot = Rect.Zero
        drop.columnEnd = 300f
        drop.quick.bounds = Rect(400f, 200f, 600f, 300f)
        drop.quick.options["done"] = Rect(400f, 200f, 600f, 300f)
        drop.start("t1")
        drop.move(Offset(500f, 220f))
        drop.quick.open()
        drop.move(Offset(500f, 220f))
        assertEquals("done", drop.quick.target)
        drop.move(Offset(150f, 220f))
        assertNull(drop.quick.target)
        assertTrue(drop.end(dropped = true))
        assertEquals(listOf("t1" to "home"), moves)
    }

    // @feature:tasks.move
    @Test
    fun droppedOnAListInBrowseItMovesThere() {
        drop.start("t1")
        drop.move(Offset(150f, 930f))
        drop.open()
        assertEquals(1, opened)
        // Anywhere while Browse is open is off the list.
        assertTrue(drop.move(Offset(150f, 220f)))
        assertEquals("list:home", drop.lit)
        assertTrue(drop.end(dropped = true))
        assertEquals(listOf("t1" to "home"), moves)
        assertEquals(1, closed)
        assertNull(picks.lit)
    }

    // @feature:tasks.drag-reorder
    @Test
    fun droppedOnTodayItGoesToTodayAndUpcomingTakesNone() {
        drop.start("t1")
        drop.open()
        drop.move(Offset(150f, 320f))
        assertNull(drop.lit)
        drop.move(Offset(150f, 70f))
        assertEquals("place:today", drop.lit)
        assertTrue(drop.end(dropped = true))
        assertEquals(listOf("t1"), todays)
        assertTrue(moves.isEmpty())
    }

    // @feature:tasks.move
    @Test
    fun theInboxTakesItButNotItsOwnListOrATool() {
        drop.start("t1")
        drop.open()
        drop.move(Offset(150f, 170f))
        assertNull(drop.lit)
        drop.move(Offset(150f, 270f))
        assertNull(drop.lit)
        drop.move(Offset(150f, 120f))
        assertEquals("place:inbox", drop.lit)
        assertTrue(drop.end(dropped = true))
        assertEquals(listOf("t1" to "inbox"), moves)
    }

    // @feature:tasks.move
    @Test
    fun cancelledOrLetGoOffAListNothingMovesAndBrowseCloses() {
        drop.start("t1")
        drop.open()
        drop.move(Offset(150f, 220f))
        assertFalse(drop.end(dropped = false))
        drop.start("t2")
        drop.open()
        drop.move(Offset(150f, 600f))
        assertFalse(drop.end(dropped = true))
        assertTrue(moves.isEmpty())
        assertEquals(2, closed)
    }

    // @feature:tasks.move
    @Test
    fun withoutBrowseOpenTheListKeepsTheDrop() {
        drop.start("t1")
        drop.move(Offset(150f, 930f))
        // Let go before the dwell: the list page's own drop (none here), Browse never opened.
        assertFalse(drop.end(dropped = true))
        assertEquals(0, opened)
        assertEquals(0, closed)
        // Not dragging: nothing is off the list, nothing opens.
        assertFalse(drop.move(Offset(150f, 930f)))
        drop.open()
        assertEquals(0, opened)
    }

    // @feature:tasks.move
    @Test
    fun aRowLitBeforeBrowseOpenedTakesNoDrop() {
        // Left over from the bar's slide-pick.
        picks.lit = "list:home"
        drop.start("t1")
        drop.open()
        assertNull(drop.lit)
        assertFalse(drop.end(dropped = true))
        assertTrue(moves.isEmpty())
    }

    // @feature:tasks.move
    @Test
    fun browseClosedMidDragGivesTheListItsDropBack() {
        drop.start("t1")
        drop.open()
        drop.move(Offset(150f, 220f))
        drop.closed()
        assertFalse(drop.browsing)
        assertNull(drop.lit)
        assertFalse(drop.move(Offset(150f, 500f)))
        assertFalse(drop.end(dropped = true))
        assertTrue(moves.isEmpty())
    }
}
