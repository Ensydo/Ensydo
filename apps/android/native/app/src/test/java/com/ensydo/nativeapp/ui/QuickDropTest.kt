package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Quick edit while a task is dragged (the web's `#aimQuick` and `#quickDropped`). */
class QuickDropTest {
    private val quicks = mutableListOf<Pair<String, String>>()
    private val moves = mutableListOf<Pair<String, String>>()
    private val drop = ListDrop(PickRegistry()).apply {
        browseSlot = Rect(100f, 900f, 200f, 960f)
        current = { "work" }
        onMove = { t, l -> moves += t to l }
        onQuick = { t, o -> quicks += t to o }
        quick.bounds = Rect(100f, 780f, 300f, 836f)
        quick.slack = 24f
    }

    /** What the open card shows: its options' places. */
    private fun opened() {
        drop.quick.open()
        drop.quick.bounds = Rect(20f, 400f, 380f, 836f)
        drop.quick.options["today"] = Rect(30f, 420f, 100f, 456f)
        drop.quick.options["p3"] = Rect(30f, 500f, 100f, 536f)
        drop.quick.options["done"] = Rect(30f, 780f, 370f, 820f)
    }

    // @feature:tasks.quick-edit
    @Test
    fun overQuickEditTheFingerIsOffTheListAndHeldItOpens() {
        drop.start("t1")
        assertFalse(drop.move(Offset(200f, 500f)))
        assertEquals(QuickDrop.State.Off, drop.quick.state)
        assertTrue(drop.move(Offset(200f, 800f)))
        assertEquals(QuickDrop.State.Hover, drop.quick.state)
        // Lit only once it's open.
        assertNull(drop.quick.target)
        opened()
        assertTrue(drop.move(Offset(50f, 510f)))
        assertEquals("p3", drop.quick.target)
        // Open, the finger may stray a little past it; further, it closes.
        assertTrue(drop.move(Offset(390f, 600f)))
        assertNull(drop.quick.target)
        assertFalse(drop.move(Offset(390f, 200f)))
        assertEquals(QuickDrop.State.Off, drop.quick.state)
    }

    // @feature:tasks.quick-edit
    @Test
    fun letGoOnAnOptionSetsOnlyThat() {
        drop.start("t1")
        drop.move(Offset(200f, 800f))
        opened()
        drop.move(Offset(50f, 430f))
        assertFalse("the row glides back: the list takes no drop", drop.end(dropped = true))
        assertEquals(listOf("t1" to "today"), quicks)
        assertTrue(moves.isEmpty())
        assertNull(drop.quick.task)
    }

    // @feature:tasks.quick-edit
    @Test
    fun letGoOnTheClosedPillOrCancelledSetsNothing() {
        drop.start("t1")
        drop.move(Offset(200f, 800f))
        assertFalse(drop.end(dropped = true))
        drop.start("t2")
        drop.move(Offset(200f, 800f))
        opened()
        drop.move(Offset(50f, 790f))
        assertEquals("done", drop.quick.target)
        drop.end(dropped = false)
        assertTrue(quicks.isEmpty())
    }

    /** A subtask dragged out of its parent: Quick edit, but not Browse's lists. */
    // @feature:tasks.quick-edit
    @Test
    fun aSubtaskDraggedOutHasQuickEditButNotBrowse() {
        drop.start("sub", browse = false)
        assertFalse(drop.move(Offset(150f, 930f)))
        assertFalse(drop.onSlot)
        assertTrue(drop.move(Offset(200f, 800f)))
    }

    /** The open card's slack stops at Browse's button, which stays a target of its own. */
    // @feature:tasks.quick-edit
    @Test
    fun theSlackLeavesBrowsesButtonAlone() {
        // The button just under the card, within its slack.
        drop.browseSlot = Rect(100f, 845f, 200f, 905f)
        drop.start("t1")
        drop.move(Offset(200f, 800f))
        opened()
        // Just below the card, in its slack: still on it.
        assertTrue(drop.move(Offset(250f, 850f)))
        assertFalse(drop.onSlot)
        assertEquals(QuickDrop.State.Open, drop.quick.state)
        // On Browse's button, also in the slack: Browse's, and the card closes.
        assertTrue(drop.move(Offset(150f, 850f)))
        assertTrue(drop.onSlot)
        assertEquals(QuickDrop.State.Off, drop.quick.state)
    }

    /** Done, a section or a list made to several lets the selection go; a day or a priority keeps it. */
    // @feature:tasks.quick-edit
    @Test
    fun doneOrAMoveForSeveralLetsTheSelectionGo() {
        val picked = setOf("t1", "t2")
        assertTrue(QuickDrop.clearsSelection("t1", "done", picked))
        assertTrue(QuickDrop.clearsSelection("t1", "s:s1", picked))
        assertTrue(QuickDrop.clearsSelection("t1", "l:home", picked))
        assertFalse(QuickDrop.clearsSelection("t1", "tomorrow", picked))
        assertFalse(QuickDrop.clearsSelection("t1", "p3", picked))
        // Alone, or not among them: it goes alone and the selection stays.
        assertFalse(QuickDrop.clearsSelection("t1", "done", setOf("t1")))
        assertFalse(QuickDrop.clearsSelection("t3", "done", picked))
    }
}
