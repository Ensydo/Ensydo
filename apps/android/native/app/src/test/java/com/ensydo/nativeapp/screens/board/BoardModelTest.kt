package com.ensydo.nativeapp.screens.board

import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.PartHead
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class BoardModelTest {
    private fun task(id: String, done: Boolean = false) =
        """{"id":"$id","listId":"l","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,"hasNotes":false,"priority":0,"pinned":false}"""

    private fun row(id: String, section: String? = null, depth: Int = 0) =
        """{"section":${section?.let { "\"$it\"" }},"pinned":false,"depth":$depth,"apart":null,"task":${task(id)}}"""

    private fun column(key: String, rows: List<String>, count: Int) = """{"key":$key,"rows":[${rows.joinToString(",")}],"count":$count}"""

    /** A board as the core publishes it (crates/ensydo-core/src/screens/board.rs `BoardScreen`). */
    private fun board(vararg columns: String, done: String = "[]", doneColumn: Boolean = true, sections: String = """[{"id":"s1","name":"Doing"},{"id":"s2","name":"Done soon"}]""") =
        JSONObject(
            """{"screen":"board","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc","doneMode":"off",""" +
                """"groupings":["section","due","priority","tag"],"sortings":["manual","due","priority","title","changed"],"view":{"group":"section","sort":"manual","dir":"asc","cards":true}},""" +
                """"sections":$sections,"columns":[${columns.joinToString(",")}],"done":$done,"doneColumn":$doneColumn}""",
        )

    // @feature:board.columns
    @Test
    fun readsTheCoresColumnsInOrderWithEachCardsSubtasks() {
        val m = BoardModel.parse(
            board(
                column("""{"kind":"noSection"}""", listOf(row("n")), 1),
                column("""{"kind":"section","id":"s1"}""", listOf(row("a", "s1"), row("a1", "s1", 1), row("a2", "s1", 2), row("b", "s1")), 2),
                column("""{"kind":"section","id":"s2"}""", emptyList(), 0),
            ),
        )
        assertEquals(listOf("none", "sec:s1", "sec:s2"), m.columns.map { it.key })
        assertEquals(listOf("none", "sec:s1", "sec:s2"), m.columns.map { it.part })
        assertEquals(listOf("", "s1", "s2"), m.columns.map { it.section })
        assertNull(m.columns[0].head)
        assertEquals(PartHead.Section("s1", "Doing", first = true, last = false), m.columns[1].head)
        assertEquals(PartHead.Section("s2", "Done soon", first = false, last = true), m.columns[2].head)
        assertEquals(listOf("a", "b"), m.columns[1].cards.map { it.id })
        assertEquals(listOf("a1", "a2"), m.columns[1].cards[0].subtasks.map { it.task.id })
        assertEquals(listOf(1, 2), m.columns[1].cards[0].subtasks.map { it.depth })
        assertEquals(listOf(1, 2, 0), m.columns.map { it.count })
        assertTrue(m.hasSections)
        assertEquals(true, m.options.view.cards)
    }

    // The list's routines, the board's first column, in the core's order; none without the field.
    // @feature:board.habits-column
    @Test
    fun readsTheListsRoutines() {
        val r = """{"id":"r1","name":"Read","icon":null,"color":"blue","kind":"build","done":false,"fraction":0.5,"progress":null,""" +
            """"listId":"l","listName":null,"checkedBy":[],"takesPart":true,"join":false}"""
        val json = board(column("""{"kind":"noSection"}""", emptyList(), 0)).put("routines", JSONArray("[$r]"))
        assertEquals(listOf("r1"), BoardModel.parse(json).routines.map { it.id })
        assertEquals(emptyList<Any>(), BoardModel.parse(board(column("""{"kind":"noSection"}""", emptyList(), 0))).routines)
    }

    // @feature:board.columns
    @Test
    fun aGroupsColumnTakesNoDropsAndNoNewTasks() {
        val m = BoardModel.parse(
            board(
                column("""{"kind":"group","group":{"kind":"priority","priority":3}}""", listOf(row("h")), 1),
                column("""{"kind":"group","group":{"kind":"noDate"}}""", listOf(row("x")), 1),
                sections = "[]",
            ),
        )
        assertEquals(listOf(null, null), m.columns.map { it.part })
        assertEquals(listOf(null, null), m.columns.map { it.section })
        assertEquals("priority", (m.columns[0].head as PartHead.Group).kind)
        assertEquals(3, (m.columns[0].head as PartHead.Group).priority)
        assertFalse(m.hasSections)
    }

    // @feature:board.completed-column
    @Test
    fun readsTheCompletedTasksAndWhetherTheBoardHasTheirColumn() {
        val m = BoardModel.parse(board(done = "[${task("d1", true)},${task("d2", true)}]", doneColumn = false))
        assertEquals(listOf("d1", "d2"), m.done.map { it.id })
        assertFalse(m.doneColumn)
    }

    @Test
    fun aListSaysWhenItsABoard() {
        val list = """{"screen":"list","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc"},"parts":[],"layout":"board"}"""
        assertTrue(ListModel.parse(JSONObject(list)).board)
        assertFalse(ListModel.parse(JSONObject(list.replace("board", "list"))).board)
    }
}
