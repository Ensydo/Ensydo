package com.ensydo.nativeapp.screens.list

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ListModelTest {
    private fun task(id: String, done: Boolean = false) =
        """{"id":"$id","listId":"l","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,"hasNotes":false,"priority":0,"pinned":false}"""

    private fun row(id: String, section: String? = null, pinned: Boolean = false, depth: Int = 0, done: Boolean = false) =
        """{"section":${section?.let { "\"$it\"" }},"pinned":$pinned,"depth":$depth,"apart":null,"task":${task(id, done)}}"""

    private fun screen(group: String, rows: String, groups: String = "[]", done: String = "[]", mode: String = "off", doneSubtasks: Int = 0) =
        JSONObject(
            """{"screen":"list","id":"l","name":"Work","description":"","inbox":false,"archived":false,"trashed":false,""" +
                """"options":{"group":"$group","sort":"manual","dir":"asc","doneMode":"$mode","groupings":["section","none","due","priority","tag"],""" +
                """"sortings":["manual","due","priority","title","changed"]},"sections":[{"id":"s1","name":"This week"},{"id":"s2","name":"Empty"}],""" +
                """"rows":[$rows],"groups":$groups,"done":$done,"doneSubtasks":$doneSubtasks,"progress":0}""",
        )

    @Test
    fun cutsTheRowsIntoPinnedLooseAndEverySectionEmptyOnesToo() {
        val m = ListModel.parse(
            screen("section", listOf(row("p", pinned = true), row("n"), row("a", "s1"), row("a2", "s1", depth = 1), row("b", "s1")).joinToString(",")),
        )
        assertEquals(listOf("pinned", "none", "sec:s1", "sec:s2"), m.parts.map { it.key })
        assertEquals(listOf("a", "a2", "b"), m.parts[2].rows.map { it.task.id })
        assertEquals(listOf(0, 1, 0), m.parts[2].rows.map { it.depth })
        // The count is the open top-level tasks; the empty section still has its heading.
        assertEquals(2, m.parts[2].open)
        assertEquals(PartHead.Section("s2", "Empty"), m.parts[3].head)
        assertEquals(0, m.parts[3].open)
        assertNull(m.parts[1].head)
        assertEquals(PartHead.Pinned, m.parts[0].head)
    }

    @Test
    fun aDoneSubtaskUnderItsParentGoesWithTheParent() {
        val m = ListModel.parse(screen("section", listOf(row("a", "s1"), row("sub", depth = 1, done = true)).joinToString(",")))
        assertEquals(listOf("a", "sub"), m.parts.single { it.key == "sec:s1" }.rows.map { it.task.id })
    }

    @Test
    fun theCompletedSectionComesLastFromTheDoneList() {
        val m = ListModel.parse(screen("section", row("a", "s1"), done = "[${task("d1", true)},${task("d2", true)}]", mode = "section", doneSubtasks = 1))
        assertEquals("done", m.parts.last().key)
        assertEquals(PartHead.Completed, m.parts.last().head)
        assertEquals(2, m.parts.last().rows.size)
        assertEquals(2, m.parts.last().open)
        assertEquals(3, m.doneCount)
        assertEquals(DoneMode.Section, m.options.doneMode)
    }

    @Test
    fun noCompletedSectionOtherwise() {
        val m = ListModel.parse(screen("section", row("a", "s1"), done = "[${task("d1", true)}]", mode = "inline"))
        assertTrue(m.parts.none { it.key == "done" })
        assertEquals(1, m.doneCount)
    }

    @Test
    fun otherGroupingsDrawTheCoresGroups() {
        val groups = """[{"key":{"kind":"overdue"},"rows":[${row("o")}]},{"key":{"kind":"day","date":"2026-12-17","days":1},"rows":[${row("t")}]},""" +
            """{"key":{"kind":"priority","priority":3},"rows":[]},{"key":{"kind":"all"},"rows":[${row("x")}]}]"""
        val m = ListModel.parse(screen("due", "", groups))
        assertEquals(listOf("grp:0", "grp:1", "grp:2", "grp:3"), m.parts.map { it.key })
        assertEquals(PartHead.Group("overdue", null, 0, 0, null, null), m.parts[0].head)
        assertEquals(1L, (m.parts[1].head as PartHead.Group).days)
        assertEquals(3, (m.parts[2].head as PartHead.Group).priority)
        assertNull(m.parts[3].head)
    }

    @Test
    fun optionsKeepTheCoresOrder() {
        val m = ListModel.parse(screen("section", ""))
        assertEquals(listOf("manual", "due", "priority", "title", "changed"), m.options.sortings)
        assertEquals(listOf("section", "none", "due", "priority", "tag"), m.options.groupings)
    }

    @Test
    fun aFoldedSectionHidesItsRowsAndMovesTheHeadingIndices() {
        val m = ListModel.parse(screen("section", listOf(row("a", "s1"), row("b", "s1")).joinToString(",")))
        // The page's header and the filter bar, a gap and s1's heading, its two rows, then a gap and s2's heading.
        assertEquals(listOf(3, 7), headingIndices(m, emptySet()))
        assertEquals(listOf(3, 5), headingIndices(m, setOf("s1")))
    }

    @Test
    fun noCompletedSectionWhenThereAreNoCompletedTasks() {
        val m = ListModel.parse(screen("section", row("a", "s1"), mode = "section"))
        assertTrue(m.parts.none { it.key == "done" })
    }
}
