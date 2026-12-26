package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.TaskRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Where a dragged row can be let go (RowDrop.kt): only geometry; the core's `drop` does the rest. */
class RowDropTest {
    private fun row(id: String, depth: Int = 0) = PartRow(TaskRow(id, id, false, "l"), depth)

    private fun model(sort: String = "manual", group: String = "section") = ListModel(
        id = "l",
        name = "L",
        options = ListOptions(group, sort, "asc", DoneMode.Off, emptyList(), emptyList()),
        parts = listOf(
            ListPart("pinned", PartHead.Pinned, listOf(row("p")), 1),
            ListPart("none", null, listOf(row("a"), row("a1", 1), row("b")), 2),
            ListPart("sec:s", PartHead.Section("s", "S"), listOf(row("x"), row("y")), 2),
            ListPart("sec:e", PartHead.Section("e", "E"), emptyList(), 0),
        ),
        doneCount = 0,
    )

    /** Pinned's places: between its tasks whatever the sorting. */
    private val pinned = listOf(DropSlot("pinned", "p", 10), DropSlot("pinned", null, 20, end = true))

    /** The page's items, each 10 tall, in the order the page draws them. */
    private val items = listOf("head:pinned", "pinned/p", "none/a", "none/a1", "none/b", "head:sec:s", "sec:s/x", "sec:s/y", "head:sec:e")
        .mapIndexed { i, k -> LaidOut(k, i * 10, i * 10 + 10) }

    // @feature:tasks.move
    @Test
    fun aTopLevelTaskOfASectionOrNoneLifts() {
        val m = model()
        assertTrue(canDrag(m, "none", "a"))
        assertTrue(canDrag(m, "none", "a1"))
        assertTrue(canDrag(m, "pinned", "p"))
        assertFalse(canDrag(model(group = "priority"), "none", "a"))
        assertFalse(canDrag(model(group = "priority"), "pinned", "p"))
    }

    // @feature:tasks.move
    @Test
    fun manualOrderOffersEveryPlaceCountedWithTheTaskInPlace() {
        val slots = dropSlots(model(), emptySet(), "none", items)
        assertEquals(
            pinned + listOf(
                DropSlot("none", "a", 20), DropSlot("none", "b", 40), DropSlot("none", null, 50, end = true),
                DropSlot("sec:s", "x", 60), DropSlot("sec:s", "y", 70), DropSlot("sec:s", null, 80, end = true),
                DropSlot("sec:e", null, 90),
            ),
            slots,
        )
        assertEquals(DropSlot("sec:s", "y", 70), nearestSlot(slots, 68))
    }

    // @feature:tasks.move
    @Test
    fun sortedByTitleOnlyTheOtherPartsTopsAndPinnedAreOffered() {
        val slots = dropSlots(model(sort = "title"), emptySet(), "none", items)
        assertEquals(pinned + listOf(DropSlot("sec:s", null, 60), DropSlot("sec:e", null, 90)), slots)
        // A pinned one: Pinned's places, and every other part's top.
        val out = dropSlots(model(sort = "title"), emptySet(), "pinned", items)
        assertEquals(pinned + listOf(DropSlot("sec:s", null, 60), DropSlot("sec:e", null, 90)), out)
    }

    /** A title that stays under the header, its heading scrolled away, takes a task; one whose list starts there is still by its own place. */
    // @feature:tasks.move
    @Test
    fun aTitleThatStaysTakesATaskFromAnotherSection() {
        val laid = listOf(LaidOut("sec:s/y", 30, 40), LaidOut("head:sec:e", 40, 50))
        val seen = listOf(LaidOut("head:sec:s", 0, 10)) + laid
        assertEquals(listOf(DropSlot("sec:s", null, 10), DropSlot("sec:e", null, 50)), dropSlots(model(sort = "title"), emptySet(), "none", seen, own = laid))
        val m = model().let { m -> m.copy(parts = m.parts.filter { it.key == "sec:s" }) }
        assertTrue(dropSlots(m, emptySet(), "sec:s", seen, own = laid).none { it.part == "none" })
    }

    /** With no task without a section their part isn't on the page: it's offered where it would start (the last pinned one can go out). */
    // @feature:tasks.pin
    @Test
    fun noSectionIsOfferedWhileNoTaskIsInIt() {
        val m = model().let { m -> m.copy(parts = m.parts.filter { it.key == "pinned" }) }
        val shown = listOf(LaidOut("head:pinned", 0, 10), LaidOut("pinned/p", 10, 20), LaidOut("after:pinned", 20, 28))
        assertEquals(pinned + DropSlot("none", null, 28), dropSlots(m, emptySet(), "pinned", shown))
        // Without Pinned: above the first section.
        val s = model().let { m -> m.copy(parts = m.parts.filter { it.key == "sec:s" }) }
        assertTrue(DropSlot("none", null, 0) in dropSlots(s, emptySet(), "sec:s", listOf(LaidOut("gap:sec:s", 0, 8), LaidOut("head:sec:s", 8, 18), LaidOut("sec:s/x", 18, 28))))
    }

    // @feature:tasks.drag-reorder
    @Test
    fun aCompletedTaskShownAmongTheOthersIsOfferedNoPlaceInPinned() {
        assertTrue(dropSlots(model(), emptySet(), "none", items, done = true).none { it.part == "pinned" })
    }

    // Sorted, several dropped in the dragged one's own part leave it where it is: no new order to wait for.
    // @feature:tasks.drag-reorder
    @Test
    fun severalDroppedInTheirSortedPartStay() {
        assertTrue(sortedInPlace(model(sort = "due"), "none", DropSlot("none", "a", 20)))
        assertFalse(sortedInPlace(model(sort = "due"), "none", DropSlot("sec:s", null, 60)))
        assertFalse(sortedInPlace(model(), "none", DropSlot("none", "a", 20)))
        assertFalse(sortedInPlace(model(sort = "due"), "pinned", DropSlot("pinned", "p", 10)))
    }

    /** A completed task goes into a section (it opens again there), not into Pinned nor within Completed. */
    // @feature:tasks.drag-reorder
    @Test
    fun aCompletedTaskGoesIntoASection() {
        val m = model().let { m -> m.copy(parts = m.parts + ListPart("done", PartHead.Completed, listOf(PartRow(TaskRow("d", "d", true, "l"), 0), PartRow(TaskRow("d1", "d1", true, "l"), 1)), 0)) }
        assertTrue(canDrag(m, "done", "d"))
        assertFalse(canDrag(m, "done", "d1"))
        assertEquals(null, dropStep(m, "d", up = true))
        val shown = items + LaidOut("head:done", 90, 100) + LaidOut("done/d", 100, 110)
        assertEquals(setOf("none", "sec:s", "sec:e"), dropSlots(m, emptySet(), "done", shown).map { it.part }.toSet())
    }

    // A new place in its own part takes the neighbour's priority or date (the core's drop).
    // @feature:tasks.move
    @Test
    fun sortedByPriorityOrDateItsOwnPartOffersEveryPlace() {
        for (sort in listOf("priority", "due")) {
            val slots = dropSlots(model(sort = sort), emptySet(), "none", items)
            assertEquals(
                pinned + listOf(
                    DropSlot("none", "a", 20), DropSlot("none", "b", 40), DropSlot("none", null, 50, end = true),
                    DropSlot("sec:s", null, 60), DropSlot("sec:e", null, 90),
                ),
                slots,
            )
        }
    }

    @Test
    fun aFoldedSectionTakesItAtItsTop() {
        val shown = items.filter { (it.key as String).startsWith("sec:s/").not() }
        val slots = dropSlots(model(), setOf("sec:s"), "none", shown)
        assertTrue(DropSlot("sec:s", null, 60) in slots)
    }

    // A slot names the task it goes before, so a list read by windows lifts too.
    // @feature:tasks.move
    @Test
    fun aListReadByWindowsLiftsToo() {
        assertTrue(canDrag(model().copy(count = 40), "none", "a"))
    }

    // TalkBack's Move up and Move down: past a top-level row with its subtasks, then into the next part that takes drops.
    // @feature:tasks.drag-reorder
    @Test
    fun aStepGoesPastARowThenIntoThePartBeside() {
        val m = model()
        assertEquals(DropSlot("none", null, 0, end = true), dropStep(m, "a", up = false))
        assertEquals(DropSlot("none", "a", 0), dropStep(m, "b", up = true))
        assertEquals(DropSlot("sec:s", null, 0), dropStep(m, "b", up = false))
        assertEquals(DropSlot("none", null, 0, end = true), dropStep(m, "x", up = true))
        assertEquals(DropSlot("sec:s", null, 0, end = true), dropStep(m, "x", up = false))
        assertEquals(DropSlot("sec:e", null, 0), dropStep(m, "y", up = false))
        // Up from the first it's pinned, down from the last pinned one it's not any more; a subtask and another grouping don't move.
        assertEquals(DropSlot("pinned", null, 0, end = true), dropStep(m, "a", up = true))
        assertEquals(null, dropStep(m, "a1", up = false))
        assertEquals(null, dropStep(m, "p", up = true))
        assertEquals(UNPINS, dropStep(m, "p", up = false))
        assertEquals(null, dropStep(model(group = "priority"), "a", up = false))
    }

    // @feature:tasks.drag-reorder
    @Test
    fun sortedByTitleAStepOnlyChangesTheSection() {
        val m = model(sort = "title")
        assertEquals(DropSlot("sec:s", null, 0), dropStep(m, "a", up = false))
        assertEquals(DropSlot("none", null, 0), dropStep(m, "y", up = true))
    }

    // @feature:tasks.drag-reorder
    @Test
    fun aStepWaitsForRowsNotReadYet() {
        val rows = WindowRows(10, 4, listOf(row("e"), row("f"), row("g")))
        val m = model().copy(parts = listOf(ListPart("none", null, rows, 10)))
        assertEquals(null, dropStep(m, "e", up = true))
        assertEquals(DropSlot("none", "g", 0), dropStep(m, "e", up = false))
        assertEquals(null, dropStep(m, "f", up = false))
        assertEquals(DropSlot("none", "f", 0), dropStep(m, "g", up = true))
    }

    // @feature:tasks.pin
    @Test
    fun aStepMovesAPinnedTaskWithinPinnedThenOutOfIt() {
        val m = model(sort = "title").let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "pinned") p.copy(rows = listOf(row("p"), row("q"))) else p }) }
        assertEquals(DropSlot("pinned", null, 0, end = true), dropStep(m, "p", up = false))
        assertEquals(DropSlot("pinned", "p", 0), dropStep(m, "q", up = true))
        assertEquals("only unpinned: it keeps its section", UNPINS, dropStep(m, "q", up = false))
        // Sorted, a step up goes a part up; from the first into Pinned.
        assertEquals(DropSlot("pinned", null, 0, end = true), dropStep(m, "b", up = true))
        // A completed one isn't pinned; without Pinned there's nothing above the first.
        val done = m.copy(parts = m.parts.map { p -> if (p.key == "none") p.copy(rows = listOf(PartRow(TaskRow("d", "d", true, "l"), 0))) else p })
        assertEquals(null, dropStep(done, "d", up = true))
        assertEquals(null, dropStep(m.copy(parts = m.parts.filter { it.key != "pinned" }), "a", up = true))
    }

    // @feature:tasks.drag-reorder
    @Test
    fun completedIsUnderTheFingerOnItsHeadingAndRowsOnly() {
        val shown = items + LaidOut("gap:done", 90, 100) + LaidOut("head:done", 100, 110) + LaidOut("done/d", 110, 120)
        assertFalse(overDone(shown, 99))
        assertTrue(overDone(shown, 100))
        assertTrue(overDone(shown, 119))
        assertFalse(overDone(shown, 120))
        // Offered while a list by section shows none.
        assertTrue(offersDone(model()))
        assertTrue(offersDone(model().copy(area = true)))
        assertFalse(offersDone(model(group = "priority")))
        assertFalse(offersDone(model().let { m -> m.copy(parts = m.parts + ListPart("done", PartHead.Completed, emptyList(), 0)) }))
    }

    // @feature:tasks.move
    @Test
    fun aSubtaskGoesAloneAlsoWhereItsShownApart() {
        val m = model().let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "sec:s") p.copy(rows = p.rows + PartRow(TaskRow("z", "z", false, "l"), 0, apart = true)) else p }) }
        assertTrue(goesAlone(m, "none", "a1"))
        assertTrue(goesAlone(m, "sec:s", "z"))
        assertFalse(goesAlone(m, "none", "a"))
    }

    /** A subtask dragged out of its parent: every place of the part it shows in (sorted, its top), and the others' as any task's. */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskDraggedOutIsOfferedItsOwnPartAndTheOthers() {
        val s = listOf(DropSlot("sec:s", "x", 60), DropSlot("sec:s", "y", 70), DropSlot("sec:s", null, 80, end = true), DropSlot("sec:e", null, 90))
        val stays = DropSlot("none", null, 30, stays = true)
        assertTrue(draggedOut(model(), "none", "a1"))
        assertFalse(draggedOut(model(), "none", "a"))
        assertEquals(
            // Right below it (before b) is where it is: it stays there.
            listOf(stays, DropSlot("none", "a", 20), DropSlot("none", null, 50, end = true)) + pinned + s,
            dropSlots(model(), emptySet(), "none", items, "a1"),
        )
        val tops = listOf(DropSlot("sec:s", null, 60), DropSlot("sec:e", null, 90))
        assertEquals(listOf(stays, DropSlot("none", null, 20)) + pinned + tops, dropSlots(model(sort = "title"), emptySet(), "none", items, "a1"))
        // A done subtask stays where it is.
        val done = model().let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "none") p.copy(rows = listOf(row("a"), PartRow(TaskRow("d", "d", true, "l"), 1))) else p }) }
        assertFalse(canDrag(done, "none", "d"))
        // Nor one under a completed task (the web's `canDragOut`).
        val under = model().let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "none") p.copy(rows = listOf(PartRow(TaskRow("a", "a", true, "l"), 0), row("a1", 1))) else p }) }
        assertFalse(canDrag(under, "none", "a1"))
    }

    /** With a sibling below it, right above the next task is still under its parent: it stays there. */
    // @feature:tasks.unnest
    @Test
    fun aboveTheNextTaskASubtaskWithASiblingBelowStays() {
        val m = model().let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "none") p.copy(rows = listOf(row("a"), row("a1", 1), row("a2", 1), row("b"))) else p }) }
        val shown = listOf("none/a", "none/a1", "none/a2", "none/b").mapIndexed { i, k -> LaidOut(k, i * 10, i * 10 + 10) }
        assertEquals(
            listOf(DropSlot("none", null, 10, stays = true), DropSlot("none", "a", 0), DropSlot("none", null, 40, end = true)),
            dropSlots(m, emptySet(), "none", shown, "a1"),
        )
    }

    /** Held and let go where it started, a subtask stays one: its own place is the nearest (the web's `staysNested`). */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskNotMovedStaysNested() {
        val slots = dropSlots(model(), emptySet(), "none", items, "a1")
        // The finger on the lifted row (top 30, height 10), not moved, or only a little.
        for (y in listOf(30, 35, 39)) assertEquals(true, nearestGap(slots, y, 30, 10)?.stays)
        // Dragged down past the next task's middle, it goes out there.
        assertEquals(DropSlot("none", null, 50, end = true), nearestGap(slots, 41, 30, 10))
        // Up past its parent's middle, it goes out before it.
        assertEquals(DropSlot("none", "a", 20), nearestGap(slots, 28, 30, 10))
    }
}
