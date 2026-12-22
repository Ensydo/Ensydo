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

    /** The page's items, each 10 tall, in the order the page draws them. */
    private val items = listOf("head:pinned", "pinned/p", "none/a", "none/a1", "none/b", "head:sec:s", "sec:s/x", "sec:s/y", "head:sec:e")
        .mapIndexed { i, k -> LaidOut(k, i * 10, i * 10 + 10) }

    // @feature:tasks.move
    @Test
    fun aTopLevelTaskOfASectionOrNoneLifts() {
        val m = model()
        assertTrue(canDrag(m, "none", "a"))
        assertTrue(canDrag(m, "none", "a1"))
        assertFalse(canDrag(m, "pinned", "p"))
        assertFalse(canDrag(model(group = "priority"), "none", "a"))
    }

    // @feature:tasks.move
    @Test
    fun manualOrderOffersEveryPlaceCountedWithTheTaskInPlace() {
        val slots = dropSlots(model(), emptySet(), "none", items)
        assertEquals(
            listOf(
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
    fun sortedByTitleOnlyTheOtherPartsTopsAreOffered() {
        val slots = dropSlots(model(sort = "title"), emptySet(), "none", items)
        assertEquals(listOf(DropSlot("sec:s", null, 60), DropSlot("sec:e", null, 90)), slots)
    }

    // A new place in its own part takes the neighbour's priority or date (the core's drop).
    // @feature:tasks.move
    @Test
    fun sortedByPriorityOrDateItsOwnPartOffersEveryPlace() {
        for (sort in listOf("priority", "due")) {
            val slots = dropSlots(model(sort = sort), emptySet(), "none", items)
            assertEquals(
                listOf(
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

    /** A subtask dragged out of its parent becomes a task of the part it shows in: every place there, sorted or not. */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskDraggedOutIsOfferedEveryPlaceOfItsOwnPartOnly() {
        for (sort in listOf("manual", "title")) {
            val slots = dropSlots(model(sort = sort), emptySet(), "none", items, "a1")
            assertEquals(listOf(DropSlot("none", "a", 20), DropSlot("none", "b", 40), DropSlot("none", null, 50, end = true)), slots)
        }
        // A done subtask stays where it is.
        val done = model().let { m -> m.copy(parts = m.parts.map { p -> if (p.key == "none") p.copy(rows = listOf(row("a"), PartRow(TaskRow("d", "d", true, "l"), 1))) else p }) }
        assertFalse(canDrag(done, "none", "d"))
    }
}
