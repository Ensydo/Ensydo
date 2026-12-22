package com.ensydo.nativeapp.screens.today

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Today's sections for the pill's row (C3b, 3KkysFsI): which section an item is in, and where each heading is. */
class TodaySectionsTest {
    private val m = sampleTodayWithRoutines

    @Test
    fun anItemIsInTheSectionOfItsKey() {
        assertNull(todaySectionOf(m, "header"))
        assertEquals("routines", todaySectionOf(m, "routines:head"))
        assertEquals("routines", todaySectionOf(m, "routines/r1"))
        assertEquals("schedule", todaySectionOf(m, "event:e1"))
        assertEquals("pinned", todaySectionOf(m, "head:pinned"))
        assertEquals("list:inbox", todaySectionOf(m, "list:inbox/t1"))
    }

    @Test
    fun theHeadingsFollowTheHeaderTheRoutinesAndEachGroupsRows() {
        val heads = todayHeadings(m, routinesFolded = false, now = 0L)
        // No events: the header, Get started's place, the Completed chip, then the routines' heading and rows, then each group's heading and rows.
        assertEquals(3, heads["routines"])
        var i = 4 + m.routines.size
        for (g in m.groups) {
            assertEquals(g.key, i, heads[g.key])
            i += 1 + g.rows.size
        }
        // Folded, the routines are their heading alone.
        assertEquals(4, todayHeadings(m, routinesFolded = true, now = 0L)[m.groups.first().key])
    }
}
