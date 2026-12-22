package com.ensydo.nativeapp.screens.list

import org.junit.Assert.assertEquals
import org.junit.Test

/** The rows make room where a lifted row would drop (dZMelzwY): what moves, and which way. */
class DropShiftsTest {
    // Five rows 44 tall; the lifted one is the second (index 1).
    private val rows = (0 until 5).map { Shown("r$it", it, it * 44) }

    @Test
    fun slotBelowTheRowsInBetweenMoveUpBehindIt() {
        // Its line between r3 and r4: r2 and r3 move up, r4 stays (the gap opens above it).
        assertEquals(mapOf("r2" to -44, "r3" to -44), dropShifts(rows, from = 1, h = 44, slotY = 176))
    }

    @Test
    fun slotAboveTheRowsInBetweenMoveDown() {
        // Its line above r0 (the fourth row lifted): r0 to r2 move down.
        assertEquals(mapOf("r0" to 44, "r1" to 44, "r2" to 44), dropShifts(rows, from = 3, h = 44, slotY = 0))
    }

    @Test
    fun whereItWasNothingMoves() {
        assertEquals(emptyMap<Any, Int>(), dropShifts(rows, from = 1, h = 44, slotY = 44))
        assertEquals(emptyMap<Any, Int>(), dropShifts(rows, from = 1, h = 44, slotY = 88))
    }

    @Test
    fun pastTheLastShownRowEverythingAfterItMovesUp() {
        assertEquals(mapOf("r2" to -44, "r3" to -44, "r4" to -44), dropShifts(rows, from = 1, h = 44, slotY = 400))
    }

    @Test
    fun aHeadingSlotOpensItsGapBelowTheHeading() {
        // A section: rows r0 r1, heading h (88..120), rows s0 s1; s1 is lifted, its line is under the heading.
        val items = listOf(Shown("r0", 0, 0), Shown("r1", 1, 44), Shown("h", 2, 88), Shown("s0", 3, 120), Shown("s1", 4, 164))
        assertEquals(mapOf("s0" to 44), dropShifts(items, from = 4, h = 44, slotY = 120))
    }

    @Test
    fun aPartsEndSlotOpensItsGapBeforeTheNextHeading() {
        // r0 lifted, dropped at the end of its part (r1's bottom): r1 moves up, the heading stays.
        val items = listOf(Shown("r0", 0, 0), Shown("r1", 1, 44), Shown("h", 2, 88), Shown("s0", 3, 120))
        assertEquals(mapOf("r1" to -44), dropShifts(items, from = 0, h = 44, slotY = 88))
    }

    // Before itself, or after itself and its subtasks: the row stays where it is.
    // @feature:tasks.move
    @Test
    fun aSlotAtTheRowsOwnPlaceKeepsIt() {
        fun keeps(id: String, slot: DropSlot) = keepsPlace(sampleList, id, slot)
        assertEquals(true, keeps("a1", DropSlot("sec:s1", "a1", 0)))
        assertEquals(true, keeps("a1", DropSlot("sec:s1", "a3", 0)))
        assertEquals(true, keeps("a3", DropSlot("sec:s1", null, 0, end = true)))
        assertEquals(false, keeps("a1", DropSlot("sec:s1", null, 0, end = true)))
        assertEquals(false, keeps("a3", DropSlot("sec:s1", "a1", 0)))
        assertEquals(false, keeps("a3", DropSlot("sec:s2", "b1", 0)))
        assertEquals(false, keeps("n1", DropSlot("sec:s3", null, 0)))
    }

    @Test
    fun theLetGoRowRestsInTheGap() {
        // The gap the others left: below, it ends at the slot's line; above, it starts there.
        assertEquals(88, dropRest(rows, from = 1, top = 44, h = 44, slotY = 176))
        assertEquals(-132, dropRest(rows, from = 3, top = 132, h = 44, slotY = 0))
        // Where it was, and past the last row.
        assertEquals(0, dropRest(rows, from = 1, top = 44, h = 44, slotY = 44))
        assertEquals(0, dropRest(rows, from = 1, top = 44, h = 44, slotY = 88))
        assertEquals(132, dropRest(rows, from = 1, top = 44, h = 44, slotY = 220))
    }

    @Test
    fun theGapNearestTheFingerIsMeasuredAtItsCentre() {
        // r1 (44..88) lifted. A line below it opens its gap above the line, one above it below the line.
        val slots = listOf(0, 44, 88, 132, 176).map { DropSlot("none", null, it) }
        // The finger at 120, a little past r2's top: the gap after r2 (line 132, centre 110) is nearer than r1's own place (centre 66).
        assertEquals(132, nearestGap(slots, 120, originTop = 44, h = 44)?.y)
        // At 30: the gap above r0 (line 0, centre 22).
        assertEquals(0, nearestGap(slots, 30, originTop = 44, h = 44)?.y)
        // Where it was: line 44 and 88 both centre on 66.
        assertEquals(66, nearestGap(slots, 66, originTop = 44, h = 44)?.let { if (it.y > 44) it.y - 22 else it.y + 22 })
    }
}
