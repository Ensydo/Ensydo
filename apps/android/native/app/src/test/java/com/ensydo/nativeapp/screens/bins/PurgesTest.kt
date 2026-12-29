package com.ensydo.nativeapp.screens.bins

import org.junit.Assert.assertEquals
import org.junit.Test

/** The Trash's purges on their way ([Purges]): each sent once, and done with when their write ends. */
class PurgesTest {
    // @feature:history.trash
    @Test
    fun aToastThatGoesTwiceSendsOnceAndAnUndoSendsNothing() {
        val p = Purges()
        p.hide(listOf("t1"))
        assertEquals(listOf("t1"), p.send(listOf("t1")))
        assertEquals(emptyList<String>(), p.send(listOf("t1")))
        p.hide(listOf("t2"))
        p.keep(listOf("t2"))
        assertEquals(emptyList<String>(), p.send(listOf("t2")))
        assertEquals(setOf("t1"), p.hidden.value)
    }

    // A Leave that failed offline shows in the Trash again, and can be tapped again.
    // @feature:history.trash
    @Test
    fun aFailedWriteShowsAgainAndGoesAgain() {
        val p = Purges()
        p.hide(listOf("l1"))
        assertEquals(listOf("l1"), p.send(listOf("l1")))
        p.ended(listOf("l1"))
        assertEquals(emptySet<String>(), p.hidden.value)
        p.hide(listOf("l1"))
        assertEquals(listOf("l1"), p.send(listOf("l1")))
    }

    // Another write's end changes nothing: what's on its way stays hidden.
    // @feature:history.trash
    @Test
    fun onlyItsOwnEndCounts() {
        val p = Purges()
        p.hide(listOf("t1"))
        p.hide(listOf("t2"))
        assertEquals(listOf("t1"), p.send(listOf("t1")))
        p.ended(listOf("t2", "t9"))
        assertEquals(setOf("t1", "t2"), p.hidden.value)
        assertEquals(emptyList<String>(), p.send(listOf("t1")))
        assertEquals(listOf("t2"), p.send(listOf("t2")))
    }

    // Logged out with the toast up: nothing was sent, so the next log-in's Trash shows them.
    // @feature:history.trash
    @Test
    fun aClosedStoreHidesNothing() {
        val p = Purges()
        p.hide(listOf("t1", "t2"))
        p.send(listOf("t1"))
        p.clear()
        assertEquals(emptySet<String>(), p.hidden.value)
        assertEquals(emptyList<String>(), p.send(listOf("t1", "t2")))
    }

    // Empty trash after one row's own Delete forever: that one isn't sent again.
    // @feature:history.trash
    @Test
    fun severalAtOnceLeaveOutWhatsOnItsWay() {
        val p = Purges()
        p.hide(listOf("t1"))
        p.send(listOf("t1"))
        p.hide(listOf("t1", "t2", "l1"))
        assertEquals(listOf("t2", "l1"), p.send(listOf("t1", "t2", "l1")))
        p.hide(listOf("t3", "l2"))
        p.keep(listOf("t3", "l2"))
        assertEquals(emptyList<String>(), p.send(listOf("t3", "l2")))
        assertEquals(setOf("t1", "t2", "l1"), p.hidden.value)
    }

    // Restored while its toast shows: it isn't sent; what's on its way already stays hidden until it ended.
    // @feature:history.trash
    @Test
    fun whatWasRestoredIsNotSent() {
        val p = Purges()
        p.hide(listOf("t1", "t2"))
        p.restored("t1")
        assertEquals(listOf("t2"), p.send(listOf("t1", "t2")))
        p.restored("t2")
        assertEquals(setOf("t2"), p.hidden.value)
    }
}
