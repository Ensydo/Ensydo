package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.screens.list.PartHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class UpcomingModelTest {
    private fun row(id: String, done: Boolean = false) =
        """{"id":"$id","listId":"w","listName":"Work","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    /** As the core writes it whole (screens/upcoming.rs): pinned, then the groups in the web's order. */
    // @feature:views.upcoming
    @Test
    fun readsTheGroupsInTheWebsOrder() {
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","pinned":[${row("p")}],"groups":[""" +
                """{"kind":"overdue","date":null,"days":null,"rows":[${row("o")}]},""" +
                """{"kind":"day","date":"2026-12-17","days":1,"rows":[${row("a")},${row("b")}]},""" +
                """{"kind":"later","date":null,"days":null,"rows":[${row("l")}]},""" +
                """{"kind":"none","date":null,"days":null,"rows":[${row("n")}]}],"done":[${row("d", true)}]}""",
        )
        val model = UpcomingModel.parse(json)
        assertEquals("2026-12-16", model.today)
        assertFalse(model.windowed)
        assertEquals(listOf("pinned", "overdue", "day:2026-12-17", "later", "noDate"), model.parts.map { it.key })
        assertEquals(PartHead.Pinned, model.parts[0].head)
        assertEquals(PartHead.Group("day", "2026-12-17", 1, 0, null, null), model.parts[2].head)
        assertEquals(listOf(TaskRow("a", "Task a", false, "w", "Work"), TaskRow("b", "Task b", false, "w", "Work")), model.parts[2].rows.map { it.task })
        assertEquals(2, model.parts[2].open)
        assertEquals(1, model.doneCount)
    }

    /** Read by windows (screens/window.rs): the parts' sizes, the window's rows, placeholders for the rest. */
    @Test
    fun readsAWindowWithPlaceholdersAround() {
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","count":10,"doneCount":2,"from":5,""" +
                """"parts":[{"head":{"group":{"key":{"kind":"pinned"},"listName":null}},"at":1,"rows":2,"open":2},""" +
                """{"head":{"day":{"kind":"day","date":"2026-12-17","days":1}},"at":4,"rows":6,"open":6}],""" +
                """"items":[${listOf("b", "c", "d").joinToString(",") { """{"task":${row(it)}}""" }}]}""",
        )
        val model = UpcomingModel.parse(json)
        assertTrue(model.windowed)
        assertEquals(10, model.count)
        assertEquals(2, model.doneCount)
        assertEquals(PartHead.Pinned, model.parts[0].head)
        val day = model.parts[1]
        assertEquals("day:2026-12-17", day.key)
        assertEquals(6, day.rows.size)
        assertTrue(day.rows[0].placeholder)
        assertEquals(listOf("b", "c", "d"), (1..3).map { day.rows[it].task.id })
        assertTrue(day.rows[4].placeholder)
    }

    /** The page's list items back to the core's: the header, a gap and a heading before each part's rows. */
    @Test
    fun mapsTheRowsOnScreenToTheCoresItems() {
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","count":10,"doneCount":0,"from":0,""" +
                """"parts":[{"head":{"group":{"key":{"kind":"pinned"},"listName":null}},"at":1,"rows":2,"open":2},""" +
                """{"head":{"day":{"kind":"later","date":null,"days":null}},"at":4,"rows":6,"open":6}],"items":[]}""",
        )
        val model = UpcomingModel.parse(json)
        // 0 header, 1 gap, 2 pinned heading, 3-4 its rows, 5 gap, 6 later's heading, 7-12 its rows.
        assertEquals(listOf(2, 6), headingIndices(model))
        assertEquals(1..2, coreRange(model, 0, 4))
        assertEquals(2..5, coreRange(model, 4, 8))
        assertNull(coreRange(model, 0, 2))
    }

    /** A row's title links come with the tasks they link to, whole or by windows, as on List and Today. */
    // @feature:tasks.task-links
    @Test
    fun rowsCarryTheirTitleLinks() {
        val linked = """"linkedTasks":[{"code":"Tr1pPl4n","id":"t2","title":"Trip","done":false,"listId":"w"}]"""
        val task = """{"id":"a","listId":"w","listName":"Work","kind":"task","title":"See Tr1pPl4n","done":false,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null,""" +
            """"titleLinks":[{"from":4,"to":12,"text":"Tr1pPl4n","task":"Tr1pPl4n","bare":true}]}"""
        val want = listOf(TitleLink(4, 12, "Tr1pPl4n", "Tr1pPl4n", true, LinkedTask("Tr1pPl4n", "t2", "Trip", false, "w")))
        val whole = UpcomingModel.parse(
            JSONObject(
                """{"screen":"upcoming","today":"2026-12-16","pinned":[],"groups":[""" +
                    """{"kind":"day","date":"2026-12-17","days":1,"rows":[$task]}],"done":[],$linked}""",
            ),
        )
        assertEquals(want, whole.parts[0].rows[0].task.links)
        val windowed = UpcomingModel.parse(
            JSONObject(
                """{"screen":"upcoming","today":"2026-12-16","count":2,"doneCount":0,"from":1,""" +
                    """"parts":[{"head":{"day":{"kind":"day","date":"2026-12-17","days":1}},"at":1,"rows":1,"open":1}],""" +
                    """"items":[{"task":$task}],$linked}""",
            ),
        )
        assertEquals(want, windowed.parts[0].rows[0].task.links)
    }
}
