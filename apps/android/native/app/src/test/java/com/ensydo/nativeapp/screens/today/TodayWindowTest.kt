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
    private fun task(n: Int, start: String, evening: Boolean = false, priority: Int? = null): JSONObject {
        val f = JSONObject().put("kind", "task").put("title", "Task $n").put("order", "b%03d".format(n))
            .put("start", JSONObject().put("date", start).put("time", JSONObject.NULL))
        if (evening) f.put("evening", true)
        priority?.let { f.put("priority", it) }
        return RealCore.record("t$n", f)
    }

    /** Until chosen on this device, Today is by date, the most important first (6zRmgfRH). */
    // @feature:views.today-default
    @Test
    fun untilChosenTodayIsByDateTheMostImportantFirst() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf<String, JSONObject>("l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"))
        records["t0"] = task(0, "2026-12-15", priority = 1)
        records["t1"] = task(1, "2026-12-15", priority = 3)
        records["t2"] = task(2, "2026-12-15")
        records["t3"] = task(3, "2026-12-15", priority = 2)
        RealCore(records).use { core ->
            core.start()
            val key = Route.Today.coreKey
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val model = TodayModel.parse(JSONObject(core.screen(key)))
            assertEquals("due" to "priority", model.options.group to model.options.sort)
            assertEquals(listOf("Task 1", "Task 3", "Task 0", "Task 2"), model.groups.flatMap { g -> g.rows.map { it.title } })
        }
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
            // By list (the native default is by date, 6zRmgfRH): the list's section among the others.
            // (Chosen: unmarked, by list and by date would be the old default, not a choice.)
            val key = """{"screen":"today","look":{"view":{"group":"list","sort":"due","dir":"asc","picked":7}}}"""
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
        // The page's head is item 0, Get started's place 1; overdue's heading 2, its rows 3..5; the list's heading 6, its rows 7..16.
        assertEquals(mapOf("overdue" to 2, "list:l" to 6), layout.heads)
        assertEquals(1..2, coreRange(model, layout, 1, 4))
        assertEquals(3..7, coreRange(model, layout, 5, 9))
        assertNull(coreRange(model, layout, 1, 2))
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
        // Header 0, Get started 1, chip 2, overdue's heading 3 and rows 4..5 above the routines (6..6+n), then the group's rows, headless.
        assertEquals(mapOf("overdue" to 3, "routines" to 6), layout.heads)
        assertEquals(mapOf("overdue" to 4, "all" to 7 + n), layout.rowsAt)
        assertEquals(listOf("overdue", "routines"), layout.order)
        assertEquals(1..4, coreRange(model, layout, 0, 7 + n + 1))
    }

    @Test
    fun aPlaceholderIsNeverARealTask() {
        val rows = TodayRows(3, 1, listOf(TaskRow("abc", "Read", false, "")))
        assertTrue(TodayRows.isPlaceholder(rows[0]))
        assertFalse(TodayRows.isPlaceholder(rows[1]))
        assertEquals(rows, TodayRows(3, 1, listOf(TaskRow("abc", "Read", false, ""))))
    }
}
