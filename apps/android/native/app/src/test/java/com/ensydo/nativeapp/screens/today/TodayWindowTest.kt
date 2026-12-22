package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Today read by windows (`screens/window.rs`): the parts' headings and counts whatever the window,
 * its rows read and placeholders for the others, and which of the core's items the rows on screen
 * are. The real core's part runs with `-PrustLib` (skipped without it).
 */
@RunWith(RobolectricTestRunner::class)
class TodayWindowTest {
    private fun task(n: Int, start: String, evening: Boolean = false): JSONObject {
        val f = JSONObject().put("kind", "task").put("title", "Task $n").put("order", "b%03d".format(n))
            .put("start", JSONObject().put("date", start).put("time", JSONObject.NULL))
        if (evening) f.put("evening", true)
        return RealCore.record("t$n", f)
    }

    @Test
    fun aLongTodayIsReadByWindowsWithItsSectionsWhole() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf<String, JSONObject>("l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"))
        for (n in 0 until 3) records["t$n"] = task(n, "2026-12-10")
        for (n in 3 until 203) records["t$n"] = task(n, "2026-12-15")
        for (n in 203 until 205) records["t$n"] = task(n, "2026-12-15", evening = true)
        RealCore(records).use { core ->
            core.start()
            val key = Route.Today.coreKey
            core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 20))
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val model = TodayModel.parse(JSONObject(core.screen(key)))
            assertTrue(model.windowed)
            // Headings and rows: overdue (1 + 3), the list's (1 + 200), evening (1 + 2).
            assertEquals(208, model.count)
            assertEquals(listOf("overdue", "list:l", "evening"), model.groups.map { it.key })
            assertEquals(listOf(3, 200, 2), model.groups.map { it.rows.size })
            assertEquals("Home", model.groups[1].name)
            val list = model.groups[1].rows
            assertEquals("Task 3", list[0].title)
            assertFalse(TodayRows.isPlaceholder(list[14]))
            assertTrue(TodayRows.isPlaceholder(list[15]))
            assertTrue(model.groups[2].rows.all(TodayRows::isPlaceholder))

            // Further down: the window moves, the sections stay.
            core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 190).put("to", 208))
            val later = TodayModel.parse(JSONObject(core.screen(key)))
            assertEquals(listOf("Task 203", "Task 204"), later.groups[2].rows.map { it.title })
            assertTrue(TodayRows.isPlaceholder(later.groups[1].rows[0]))
        }
    }

    @Test
    fun theRowsOnScreenAreTheCoresItemsOfTheirGroups() {
        fun rows(n: Int) = TodayRows(n, 0, emptyList())
        val model = TodayModel(
            "2026-12-15",
            listOf(
                TodayGroup("overdue", TodaySection.Overdue, null, rows(3), at = 1),
                TodayGroup("list:l", TodaySection.List, "Home", rows(10), at = 5),
            ),
            count = 15,
        )
        val layout = todayLayout(model, routinesFolded = false, now = 0)
        // The page's head is item 0; overdue's heading 1, its rows 2..4; the list's heading 5, its rows 6..15.
        assertEquals(mapOf("overdue" to 1, "list:l" to 5), layout.heads)
        assertEquals(1..2, coreRange(model, layout, 0, 3))
        assertEquals(3..7, coreRange(model, layout, 4, 8))
        assertNull(coreRange(model, layout, 0, 1))
    }

    /**
     * Grouped by none (no heading), with the Completed chip and Overdue on top of the routines
     * (View options, 4jaNp1Lu): the rows still map to the core's items.
     */
    @Test
    fun aHeadlessGroupAndTheChipKeepTheRowsOnTheirItems() {
        fun rows(n: Int) = TodayRows(n, 0, emptyList())
        val model = TodayModel(
            "2026-12-15",
            listOf(
                TodayGroup("overdue", TodaySection.Overdue, null, rows(2), at = 1),
                TodayGroup("all", TodaySection.Group, null, rows(4), at = 3),
            ),
            routines = com.ensydo.nativeapp.screens.routines.sampleTodayRoutines,
            count = 7,
            options = com.ensydo.nativeapp.screens.list.ListOptions(
                "none", "due", "asc", com.ensydo.nativeapp.screens.list.DoneMode.Off, emptyList(), emptyList(),
                view = com.ensydo.nativeapp.screens.list.ViewConfig("none", "due", "asc", overdue = "top"),
            ),
            doneCount = 2,
        )
        val n = model.routines.size
        val layout = todayLayout(model, routinesFolded = false, now = 0)
        // Header 0, chip 1, overdue's heading 2 and rows 3..4 above the routines (5..5+n), then the group's rows, headless.
        assertEquals(mapOf("overdue" to 2, "routines" to 5), layout.heads)
        assertEquals(mapOf("overdue" to 3, "all" to 6 + n), layout.rowsAt)
        assertEquals(listOf("overdue", "routines"), layout.order)
        assertEquals(1..4, coreRange(model, layout, 0, 6 + n + 1))
    }

    @Test
    fun aPlaceholderIsNeverARealTask() {
        val rows = TodayRows(3, 1, listOf(TaskRow("abc", "Read", false, "")))
        assertTrue(TodayRows.isPlaceholder(rows[0]))
        assertFalse(TodayRows.isPlaceholder(rows[1]))
        assertEquals(rows, TodayRows(3, 1, listOf(TaskRow("abc", "Read", false, ""))))
    }
}
