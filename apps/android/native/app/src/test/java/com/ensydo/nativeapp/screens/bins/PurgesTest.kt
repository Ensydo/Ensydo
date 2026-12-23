package com.ensydo.nativeapp.screens.bins

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Trash's purges on their way ([Purges]): each sent once, and done with when their write ends. */
class PurgesTest {
    // @feature:history.trash
    @Test
    fun aToastThatGoesTwiceSendsOnceAndAnUndoSendsNothing() {
        val p = Purges()
        p.hide("t1")
        assertTrue(p.send("t1"))
        assertFalse(p.send("t1"))
        p.hide("t2")
        p.keep("t2")
        assertFalse(p.send("t2"))
        assertEquals(setOf("t1"), p.hidden.value)
    }

    // A Leave that failed offline shows in the Trash again, and can be tapped again.
    // @feature:history.trash
    @Test
    fun aFailedWriteShowsAgainAndGoesAgain() {
        val p = Purges()
        p.hide("l1")
        assertTrue(p.send("l1"))
        p.ended(listOf("l1"))
        assertEquals(emptySet<String>(), p.hidden.value)
        p.hide("l1")
        assertTrue(p.send("l1"))
    }

    // Another write's end changes nothing: what's on its way stays hidden.
    // @feature:history.trash
    @Test
    fun onlyItsOwnEndCounts() {
        val p = Purges()
        p.hide("t1")
        p.hide("t2")
        assertTrue(p.send("t1"))
        p.ended(listOf("t2", "t9"))
        assertEquals(setOf("t1", "t2"), p.hidden.value)
        assertFalse(p.send("t1"))
        assertTrue(p.send("t2"))
    }
}
