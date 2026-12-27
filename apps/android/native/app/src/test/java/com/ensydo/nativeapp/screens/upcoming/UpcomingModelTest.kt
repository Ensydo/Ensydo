package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.screens.list.liftPlaces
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
        assertEquals(listOf(2, 6), headStarts(model).map { it.first })
        assertEquals(1..2, coreRange(model, 0, 4))
        assertEquals(2..5, coreRange(model, 4, 8))
        assertNull(coreRange(model, 0, 2))
    }

    /** The core's Upcoming with a calendar's week (upcoming-events.json, written by the core's test). */
    // @feature:calendars.events-in-today
    @Test
    fun readsTheWeeksEventsByDayAsTheCoreSentThem() {
        val model = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events.json")!!.readText()))
        val e = model.events
        assertEquals(listOf("2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"), e.days.map { it.date })
        assertEquals(listOf(0L, 1L, 2L, 3L, 6L), e.days.map { it.days })
        val today = e.days[0].events
        assertEquals(listOf("Lunch", "Party"), today.rows.map { it.title })
        assertEquals(EventTime.From(21 * 60), today.rows[1].time)
        // Tomorrow, the party began the day before: a chip, until 02:00.
        val tomorrow = e.days[1].events
        assertEquals(listOf("Party"), tomorrow.chips.map { it.title })
        assertEquals(EventTime.UntilTime(2 * 60), tomorrow.chips[0].time)
        assertEquals(EventTime.Until("2026-12-18", 1, true), e.days[2].events.chips[0].time)
        assertEquals(6, e.count)
        // The next tick: lunch's end (13:00 in Berlin).
        assertEquals(1_797_336_000_000L, e.nextChangeAt)
        // By date, each day's events are under its day: the days with events and the tasks' have groups (6zRmgfRH).
        assertTrue(e.byDay)
        val days = listOf("2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21")
        assertEquals(days.map { UpcomingModel.dayKey(it) }, model.parts.map { it.key })
        assertEquals(listOf(0, 1, 0, 0, 1, 0), model.parts.map { it.rows.size })
        assertEquals("2026-12-17", model.eventsOf(model.parts[2])?.date)
        assertNull(model.eventsOf(model.parts[4]))
        assertFalse(model.empty)
        // By list, the week stays in a Schedule of its own, after the groups.
        val byList = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events-by-list.json")!!.readText()))
        assertFalse(byList.events.byDay)
        assertTrue(byList.parts.none { byList.eventsOf(it) != null })
    }

    /** By date, a day's events stand between its heading and its tasks: a drag opens its gap under them, and the week strip and its place know them (6zRmgfRH). */
    // @feature:calendars.events-under-day
    @Test
    fun aDragOpensUnderADaysEvents() {
        val model = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events.json")!!.readText()))
        val day = model.parts[1]
        val lead = { p: com.ensydo.nativeapp.screens.list.ListPart -> model.eventsOf(p)?.let { it.events.chips.size + it.events.rows.size } ?: 0 }
        assertEquals(1, lead(day))
        // A row lifted over the day from another: the gap opens under the day's event, so its heading stays shut over it and its row opens.
        val from = model.parts[4]
        val places = liftPlaces(model.parts, from.key + "/" + from.rows[0].task.id, DropSlot(day.key, null, 0), headed = true, lead = lead)
        assertEquals(com.ensydo.nativeapp.ui.Edge.Inner, places["head:" + day.key]?.bottom)
        assertEquals(com.ensydo.nativeapp.ui.Edge.Open, places[day.key + "/" + day.rows[0].task.id]?.top)
        // A drop on a day opens under its events, not between its heading and them.
        val items = listOf(LaidOut("head:" + day.key, 0, 40), LaidOut("events:" + day.key, 40, 120), LaidOut("head:" + model.parts[2].key, 140, 180))
        val drag = model.dragging()
        assertEquals(listOf(120), daySlots(drag, "elsewhere", items).filter { it.part == day.key }.map { it.y })
        assertEquals("2026-12-16", dayOf("events:" + day.key, model.today))
        assertEquals(headStarts(model).first { it.second == day.key }.first, placeOf(model, "2026-12-16"))
    }

    /** Read by windows, the week's events come in the head; the page's items under them move down. */
    // @feature:calendars.events-in-today
    @Test
    fun readsTheEventsInAWindowedHead() {
        val event = """{"key":"home/l","calendarId":"home","title":"Lunch","color":"green","free":false,"joinUrl":null,""" +
            """"allDay":false,"startMs":10,"endMs":20,"startDate":null,"lastDate":null,"beganBefore":false,"endsAfter":false,""" +
            """"past":false,"time":{"kind":"between","start":720,"end":780}}"""
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","count":10,"doneCount":0,"from":0,""" +
                """"events":{"days":[{"date":"2026-12-16","days":0,"chips":[],"rows":[$event]},""" +
                """{"date":"2026-12-18","days":2,"chips":[$event],"rows":[]}],"count":2,"nextChangeAt":20},""" +
                """"parts":[{"head":{"group":{"key":{"kind":"pinned"},"listName":null}},"at":1,"rows":2,"open":2}],"items":[]}""",
        )
        val model = UpcomingModel.parse(json)
        assertEquals(listOf(0L, 2L), model.events.days.map { it.days })
        assertEquals(20L, model.events.nextChangeAt)
        assertEquals(2, model.events.count)
        // 0 header, 1 gap, 2 pinned heading, 3-4 its rows, then the Schedule after the groups (6zRmgfRH):
        // 5 its heading, 6-7 its days.
        assertEquals(listOf(2), headStarts(model).map { it.first })
        assertEquals(1..2, coreRange(model, 0, 7))
        assertEquals(5, scheduleAt(model))
        assertEquals(7, placeOf(model, "2026-12-18"))
        assertNull(dayOf("head:schedule", model.today))
    }

    // @feature:calendars.events-in-today
    @Test
    fun noEventsIsAnEmptySchedule() {
        val json = JSONObject("""{"screen":"upcoming","today":"2026-12-16","pinned":[],"groups":[],"done":[]}""")
        val e = UpcomingModel.parse(json).events
        assertEquals(0, e.count)
        assertNull(e.nextChangeAt)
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

    /** A drag shows the core's empty groups where it puts them; a drop on one sends the core's `drop` for it. */
    // @feature:tasks.drag-reorder
    @Test
    fun aDragShowsTheEmptyDaysAndDropsOnThem() {
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","pinned":[${row("p")}],"groups":[""" +
                """{"kind":"day","date":"2026-12-17","days":1,"rows":[${row("a")}],"drop":{"on":"2026-12-17"}}],"done":[],"empty":[""" +
                """{"kind":"day","date":"2026-12-16","days":0,"drop":{"on":"2026-12-16"},"before":1},""" +
                """{"kind":"later","date":null,"days":null,"drop":"later","before":2},""" +
                """{"kind":"none","date":null,"days":null,"drop":"none","before":2}]}""",
        )
        val model = UpcomingModel.parse(json)
        assertEquals(listOf("pinned", "day:2026-12-17"), model.parts.map { it.key })
        val drag = model.dragging()
        assertEquals(listOf("pinned", "day:2026-12-16", "day:2026-12-17", "later", "noDate"), drag.parts.map { it.key })
        assertTrue(drag.parts[1].rows.isEmpty())
        // Slots under every heading but the one it came from, Pinned's and Overdue's.
        val items = drag.parts.mapIndexed { i, p -> LaidOut("head:" + p.key, i * 100, i * 100 + 40) }
        assertEquals(listOf("day:2026-12-16", "later", "noDate"), daySlots(drag, "day:2026-12-17", items).map { it.part })
        assertEquals("""{"on":"2026-12-16"}""", drag.drops["day:2026-12-16"].toString())
        assertEquals("later", drag.drops["later"])
        assertEquals("none", drag.drops["noDate"])
        assertNull(drag.drops["pinned"])
    }

    /** Upcoming's View options as the core writes them (a view's `ListOptions`). */
    private fun options(group: String, done: String = "off") =
        """{"group":"$group","sort":"due","dir":"asc","dirApplies":true,"doneMode":"$done","groupings":["none","list","due","priority","tag"],""" +
            """"sortings":["manual","due","priority","title","changed"],"view":{"group":"$group","sort":"due","dir":"asc"},"changed":[]}"""

    /** Grouped otherwise than by date (View options, 4jaNp1Lu): the core's `parts`, a view's groups. */
    // @feature:views.sort-group
    @Test
    fun readsTheGroupsOfAnotherGrouping() {
        val json = JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","options":${options("list")},"pinned":[${row("p")}],"groups":[],"empty":[],"parts":[""" +
                """{"key":{"kind":"list","id":"w"},"listName":"Work","rows":[${row("a")},${row("b")}]},""" +
                """{"key":{"kind":"list","id":"h"},"listName":"Home","rows":[${row("c")}]}],"done":[${row("d", true)}]}""",
        )
        val model = UpcomingModel.parse(json)
        assertEquals("list", model.options.group)
        assertEquals(listOf("pinned", "list:w", "list:h"), model.parts.map { it.key })
        assertEquals("Work", (model.parts[1].head as PartHead.Group).listName)
        assertEquals(2, model.parts[1].open)
        // Completed, the chip off: counted, not shown; no day takes a drop.
        assertEquals(1, model.doneCount)
        assertTrue(model.chips.doneChip)
        assertTrue(model.drops.isEmpty())
        // Grouping none: one group without a heading.
        val none = UpcomingModel.parse(
            JSONObject("""{"today":"2026-12-16","options":${options("none")},"groups":[],"parts":[{"key":{"kind":"all"},"listName":null,"rows":[${row("a")}]}],"done":[]}"""),
        )
        assertEquals(listOf("all"), none.parts.map { it.key })
        assertNull(none.parts.single().head)
        assertFalse(none.chips.doneChip)
    }

    /** The Completed chip's section: the completed tasks under Completed at the end, whole and by windows. */
    // @feature:views.completed-toggle
    @Test
    fun completedTasksInTheirSectionAtTheEnd() {
        val whole = UpcomingModel.parse(
            JSONObject(
                """{"today":"2026-12-16","options":${options("due", "section")},"pinned":[],"groups":[""" +
                    """{"kind":"day","date":"2026-12-17","days":1,"rows":[${row("a")}]}],"done":[${row("d", true)}]}""",
            ),
        )
        assertEquals(listOf("day:2026-12-17", "done"), whole.parts.map { it.key })
        assertEquals(PartHead.Completed, whole.parts.last().head)
        assertFalse(whole.empty)

        val items = """[{"group":{"key":{"kind":"priority","priority":3},"listName":null}},{"task":${row("a")}},{"done":{"count":1}},{"task":${row("d", true)}}]"""
        val windowed = UpcomingModel.parse(
            JSONObject(
                """{"screen":"upcoming","today":"2026-12-16","options":${options("priority", "section")},"count":4,"doneCount":1,"from":0,"parts":[""" +
                    """{"head":{"group":{"key":{"kind":"priority","priority":3},"listName":null}},"at":1,"rows":1,"open":1},""" +
                    """{"head":{"done":{"count":1}},"at":3,"rows":1,"open":0}],"items":$items}""",
            ),
        )
        assertEquals(listOf("priority:3", "done"), windowed.parts.map { it.key })
        assertEquals(PartHead.Group("priority", null, 0, 3, null, null), windowed.parts[0].head)
        assertEquals(PartHead.Completed, windowed.parts[1].head)
        assertEquals(1, windowed.parts[1].open)
        assertEquals("Task d", windowed.parts[1].rows.single().task.title)
    }
}
