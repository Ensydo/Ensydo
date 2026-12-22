package com.ensydo.nativeapp.screens.smart

import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.PartHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Today's board as the core sends it (src/test/resources/smart-board-today.json, written by
 * crates/ensydo-core/tests/screens_smart_board.rs): parsed as laid out, nothing grouped here.
 */
@RunWith(RobolectricTestRunner::class)
class SmartBoardModelTest {
    private val json = JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText())

    // @feature:views.smart-board
    @Test
    fun theCoresColumnsAreTheBoardsInTheirOrder() {
        val m = SmartBoardModel.parse(json)
        val b = m.board
        assertEquals("2026-12-15", m.today)
        assertEquals(listOf(PartHead.Pinned), b.columns.take(1).map { it.head })
        val heads = b.columns.map { it.head }
        assertEquals("overdue", (heads[1] as PartHead.Group).kind)
        assertEquals(listOf("Work", "Home"), heads.subList(2, 4).map { (it as PartHead.Group).listName })
        assertEquals("evening", (heads[4] as PartHead.Group).kind)
        // A card's subtasks are under it; no column takes a dropped card (they're groups).
        val work = b.columns[2]
        assertEquals(listOf("Draft the Q1 plan", "Review open pull requests"), work.cards.map { it.row.task.title })
        assertEquals(listOf("Outline the goals", "Gather last quarter's numbers"), work.cards[0].subtasks.map { it.task.title })
        assertTrue(b.columns.all { it.part == null && it.section == null })
        // No Completed column on a smart view's board; the chip's own.
        assertTrue(b.done.isEmpty() && !b.doneColumn)
        assertEquals(DoneMode.Off, b.options.doneMode)
        assertEquals(listOf("list", "due", "priority", "tag"), b.options.groupings)
        assertTrue(m.offersDone)
        assertNull(m.name)
    }
}
