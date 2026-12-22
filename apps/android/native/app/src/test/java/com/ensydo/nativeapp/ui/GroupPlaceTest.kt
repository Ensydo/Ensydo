package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.ui.Edge.Inner
import com.ensydo.nativeapp.ui.Edge.Open
import com.ensydo.nativeapp.ui.Edge.Outer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Where a row stands in its group (P8CiNqqg): large corners at the group's ends, small ones between rows. */
class GroupPlaceTest {
    // @feature:sections.manage
    @Test
    fun theEndsAreLargeAndTheRowsBetweenSmall() {
        assertEquals(GroupPlace(Outer, Inner, line = false), groupPlace(0, 3))
        assertEquals(GroupPlace(Inner, Inner, line = true), groupPlace(1, 3))
        assertEquals(GroupPlace(Inner, Outer, line = true), groupPlace(2, 3))
        assertEquals(GroupPlace.Single, groupPlace(0, 1))
    }

    @Test
    fun aHeadingOnTheGroupIsItsTop() {
        assertEquals(Inner, groupPlace(0, 3, headed = true).top)
        assertEquals(GroupPlace(Inner, Outer), groupPlace(0, 1, headed = true))
        assertEquals(GroupPlace(Outer, Inner), headPlace(alone = false))
        assertEquals(GroupPlace.Single, headPlace(alone = true))
    }

    /** Four rows, the first held over its own place: the second is no longer under it, but beside the gap. */
    @Test
    fun aLiftedRowLeavesAnOpenGap() {
        val places = dragPlaces(4, removed = 0, slot = 0)
        assertEquals(null, places[0])
        assertEquals(Open, places.getValue(1).top)
        assertEquals(Outer, places.getValue(3).bottom)
    }

    @Test
    fun theRowsThatMakeRoomTakeTheirPlaceAfterTheDrop() {
        // The first of four goes to the end: the second becomes the top, the last opens to the gap under it.
        val end = dragPlaces(4, removed = 0, slot = 4)
        assertEquals(GroupPlace(Outer, Inner), end.getValue(1))
        assertEquals(GroupPlace(Inner, Open, line = true), end.getValue(3))
        // Between the third and the fourth.
        val mid = dragPlaces(4, removed = 0, slot = 3)
        assertEquals(Open, mid.getValue(2).bottom)
        assertEquals(GroupPlace(Open, Outer), mid.getValue(3))
    }

    @Test
    fun theGroupARowLeavesClosesAndTheOneItEntersOpens() {
        // The last of three goes to another group: the second becomes the end.
        assertEquals(Outer, dragPlaces(3, removed = 2, slot = null).getValue(1).bottom)
        // Two become one: all large.
        assertEquals(GroupPlace.Single, dragPlaces(2, removed = 1, slot = null).getValue(0))
        // From elsewhere to the top of two.
        val into = dragPlaces(2, removed = null, slot = 0)
        assertEquals(GroupPlace(Open, Inner), into.getValue(0))
        assertEquals(GroupPlace(Inner, Outer, line = true), into.getValue(1))
    }

    @Test
    fun aHeadingOnTheGroupOpensAndClosesToo() {
        assertEquals(Open, dragPlaces(2, removed = null, slot = 0, headed = true).getValue(-1).bottom)
        // Its only row lifted away: it stands alone.
        assertEquals(GroupPlace.Single, dragPlaces(1, removed = 0, slot = null, headed = true).getValue(-1))
        assertEquals(Inner, dragPlaces(3, removed = 2, slot = null, headed = true).getValue(0).top)
    }

    /** Against the rule itself: the group as it is after the drop, at every size, row and slot. */
    @Test
    fun everyPlaceIsTheOneAfterTheDrop() {
        for (headed in listOf(false, true)) for (size in 1..6) for (removed in listOf(null) + (0 until size)) for (slot in listOf(null) + (0..size)) {
            // -2: the lifted row.
            val after = (0..size).flatMap { i -> listOfNotNull((-2).takeIf { slot == i }, i.takeIf { it < size && it != removed }) }
            val places = dragPlaces(size, removed, slot, headed)
            after.forEachIndexed { at, row ->
                if (row < 0) return@forEachIndexed
                val still = groupPlace(at, after.size, headed)
                val want = still.copy(
                    top = if (after.getOrNull(at - 1) == -2) Open else still.top,
                    bottom = if (after.getOrNull(at + 1) == -2) Open else still.bottom,
                    line = still.line && after.getOrNull(at - 1) != -2,
                )
                // A row that isn't named keeps the place it has.
                assertEquals("$size -$removed +$slot headed=$headed row $row", want, places[row] ?: groupPlace(row, size, headed))
            }
        }
    }

    @Test
    fun aLongGroupNamesOnlyTheRowsBesideTheGapAndItsEnds() {
        assertTrue(dragPlaces(20_000, removed = 10_000, slot = 15_000, headed = true).size < 16)
    }
}
