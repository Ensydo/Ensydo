package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import com.ensydo.nativeapp.screens.list.PartHead
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayModelTest {
    private fun row(id: String, list: String, done: Boolean = false) =
        """{"id":"$id","listId":"$list","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    /** Today's View options as the core writes them (a view's `ListOptions`). */
    private fun options(group: String = "list", done: String = "off", overdue: String? = null): String {
        val view = """{"group":"$group","sort":"due","dir":"asc"${if (overdue != null) ",\"overdue\":\"$overdue\"" else ""}}"""
        return """{"group":"$group","sort":"due","dir":"asc","dirApplies":true,"doneMode":"$done","groupings":["none","list","due","priority","tag"],""" +
            """"sortings":["manual","due","priority","title","changed"],"lines":2,"lineChoices":[1,2,3,4,0],"notes":false,"view":$view,"changed":[],"columnWidth":288}"""
    }

    /** A list's group as the core writes it: its key, its list, its rows. */
    private fun listGroup(id: String, name: String, vararg rows: String) =
        """{"key":{"kind":"list","id":"$id"},"list":{"listId":"$id","name":"$name","icon":{"kind":"lucide","name":"list"},"color":null,"inbox":false},"rows":[${rows.joinToString(",")}]}"""

    /** As the core writes it (screens/today.rs): the web's order, empty sections left out. */
    @Test
    fun readsTheSectionsInTheWebsOrder() {
        val json = JSONObject(
            """{"screen":"today","today":"2026-12-16","nextDayAt":1,"options":${options(done = "section")},"pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[${listGroup("i", "Inbox", row("a", "i"), row("b", "i"))}],""" +
                """"evening":[${row("e", "i")}],"done":[${row("d", "i", true)}],"routines":[]}""",
        )
        val model = TodayModel.parse(json)
        assertEquals("2026-12-16", model.date)
        assertEquals(listOf("overdue", "list:i", "evening", "done"), model.groups.map { it.key })
        assertEquals("Inbox", model.groups[1].name)
        assertEquals(listOf(TaskRow("a", "Task a", false, "i", "L"), TaskRow("b", "Task b", false, "i", "L")), model.groups[1].rows)
        assertTrue(model.groups.last().rows.single().done)
        assertEquals(1L, model.nextDayAt)
    }

    /** A list's group carries the list's icon, colour and Inbox flag for its heading (today.rs `ListGroup`). */
    @Test
    fun aListsGroupReadsItsIconColourAndInbox() {
        val json = JSONObject(
            """{"today":"2026-12-16","pinned":[],"overdue":[],"evening":[],"done":[],"groups":[""" +
                """{"listId":"a","name":"Agents","icon":{"kind":"lucide","name":"list"},"color":"violet","inbox":false,"rows":[${row("x", "a")}]},""" +
                """{"listId":"i","name":"Inbox","icon":{"kind":"lucide","name":"inbox"},"color":null,"inbox":true,"rows":[${row("y", "i")}]}]}""",
        )
        val (agents, inbox) = TodayModel.parse(json).groups
        assertEquals("violet", agents.color)
        assertEquals(false, agents.inbox)
        assertEquals(ListGlyph.Lucide(LucidePaths.List), agents.icon)
        assertEquals(null, inbox.color)
        assertTrue(inbox.inbox)
    }

    @Test
    fun onlyDoneTasksIsAnEmptyDay() {
        val json = JSONObject("""{"today":"2026-12-16","pinned":[],"overdue":[],"groups":[],"evening":[],"done":[${row("d", "i", true)}]}""")
        assertTrue(TodayModel.parse(json).empty)
        assertEquals(null, TodayModel.parse(json).nextDayAt)
    }

    /** The core's Today with a calendar's events (today-events.json, written by the core's test). */
    // @feature:calendars.events-in-today
    @Test
    fun readsTheDaysEventsAsTheCoreSentThem() {
        val json = JSONObject(javaClass.getResource("/today-events.json")!!.readText())
        val model = TodayModel.parse(json)
        val e = model.events
        assertEquals(listOf("Trip", "Night shift"), e.chips.map { it.title })
        assertEquals(listOf("Breakfast", "Lunch with Sam", "Call the bank", "Focus time", "Party"), e.rows.map { it.title })
        assertEquals(EventTime.Until("2026-12-16", 1, true), e.chips[0].time)
        assertEquals(EventTime.UntilTime(6 * 60), e.chips[1].time)
        assertEquals(EventTime.Between(8 * 60, 8 * 60 + 30), e.rows[0].time)
        assertEquals(EventTime.At(15 * 60), e.rows[2].time)
        assertEquals(EventTime.From(21 * 60), e.rows[4].time)
        assertTrue(e.rows[0].past && !e.rows[1].past)
        assertTrue(e.rows[1].joinUrl != null && e.rows[3].free)
        assertEquals("home/a", e.rows[1].key)
        // The heading's count, as the core counted.
        assertEquals(7, e.count)
        // The next tick: lunch's end (13:00), before the day's.
        assertEquals(e.nextChangeAt, model.nextTickAt)
        assertTrue(model.nextTickAt!! < model.nextDayAt!!)
        // No tasks: an empty day all the same (its events are above the words).
        assertTrue(model.empty)
    }

    @Test
    fun noEventsTicksAtTheDaysEnd() {
        val json = JSONObject("""{"today":"2026-12-16","nextDayAt":5,"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}""")
        val model = TodayModel.parse(json)
        assertEquals(0, model.events.count)
        assertEquals(5L, model.nextTickAt)
    }

    // @feature:views.options
    @Test
    fun readsTodaysViewOptions() {
        val json = JSONObject("""{"today":"2026-12-16","options":${options(group = "priority", overdue = "top")},"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}""")
        val o = TodayModel.parse(json).options
        assertEquals("priority", o.group)
        assertEquals("top", o.view.overdue)
        assertEquals(listOf("none", "list", "due", "priority", "tag"), o.groupings)
        assertEquals(listOf("manual", "due", "priority", "title", "changed"), o.sortings)
    }

    /** Completed tasks show as the Completed chip says: off (counted only), in a section at the end. */
    // @feature:views.completed-toggle
    @Test
    fun completedTasksShowOnlyInTheirSectionWhileTheChipPutsThemThere() {
        fun today(done: String) = TodayModel.parse(
            JSONObject(
                """{"today":"2026-12-16","options":${options(done = done)},"pinned":[],"overdue":[],""" +
                    """"groups":[${listGroup("i", "Inbox", row("a", "i"))}],"evening":[],"done":[${row("d", "i", true)},${row("f", "i", true)}]}""",
            ),
        )
        val off = today("off")
        assertEquals(listOf("list:i"), off.groups.map { it.key })
        assertEquals(2, off.doneCount)
        assertTrue(off.chips.doneChip)
        val section = today("section")
        assertEquals(listOf("list:i", "done"), section.groups.map { it.key })
        assertEquals(TodaySection.Done, section.groups.last().section)
        assertEquals(2, section.groups.last().rows.size)
        // Nothing completed and the chip off: no chip.
        val none = TodayModel.parse(JSONObject("""{"today":"2026-12-16","options":${options()},"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}"""))
        assertFalse(none.chips.doneChip)
    }

    /** Overdue at the bottom: after this evening, as the core's items have it. */
    // @feature:views.options
    @Test
    fun overdueAtTheBottomComesAfterThisEvening() {
        val json = JSONObject(
            """{"today":"2026-12-16","options":${options(overdue = "bottom")},"pinned":[${row("p", "i")}],"overdue":[${row("o", "w")}],""" +
                """"groups":[${listGroup("i", "Inbox", row("a", "i"))}],"evening":[${row("e", "i")}],"done":[]}""",
        )
        val model = TodayModel.parse(json)
        assertEquals(listOf("pinned", "list:i", "evening", "overdue"), model.groups.map { it.key })
        assertEquals(0, model.aboveRoutines)
        // On top: the pinned and overdue groups go above the routines.
        val top = TodayModel.parse(JSONObject(json.toString().replace("\"overdue\":\"bottom\"", "\"overdue\":\"top\"")))
        assertEquals(listOf("pinned", "overdue", "list:i", "evening"), top.groups.map { it.key })
        assertEquals(2, top.aboveRoutines)
    }

    /** Grouped by another grouping: each group by its `GroupKey`, headed as a view's; none for `all`. */
    // @feature:views.sort-group
    @Test
    fun aGroupOfAnotherGroupingIsHeadedByItsKey() {
        val json = JSONObject(
            """{"today":"2026-12-16","options":${options(group = "priority")},"pinned":[],"overdue":[],"evening":[],"done":[],"groups":[""" +
                """{"key":{"kind":"priority","priority":3},"list":null,"rows":[${row("a", "i")}]},""" +
                """{"key":{"kind":"tag","tag":"home"},"rows":[${row("b", "i")}]},""" +
                """{"key":{"kind":"all"},"list":null,"rows":[${row("c", "i")}]}]}""",
        )
        val (high, home, all) = TodayModel.parse(json).groups
        assertEquals("priority:3", high.key)
        assertEquals(TodaySection.Group, high.section)
        assertEquals(PartHead.Group("priority", null, 0, 3, null, null), high.head)
        assertEquals("tag:home", home.key)
        assertEquals("home", (home.head as PartHead.Group).tag)
        assertEquals("all", all.key)
        assertNull(all.head)
        assertFalse(all.headed)
        assertTrue(high.headed)
    }

    /** Read by windows: a group's head of another grouping, the pinned one's, and the Completed section's. */
    @Test
    fun aWindowsHeadsOfEveryKind() {
        fun part(head: String, at: Int, rows: Int) = """{"head":$head,"at":$at,"rows":$rows,"open":$rows}"""
        val items = """[{"group":{"key":{"kind":"pinned"},"listName":null}},{"task":${row("p", "i")}},""" +
            """{"heading":{"name":"overdue"}},{"task":${row("o", "w")}},""" +
            """{"group":{"key":{"kind":"day","date":"2026-12-16","days":0},"listName":null}},{"task":${row("a", "i")}},""" +
            """{"todayList":{"listId":"w","name":"Work","icon":{"kind":"lucide","name":"list"},"color":"violet","inbox":false}},{"task":${row("b", "w")}},""" +
            """{"heading":{"name":"evening"}},{"task":${row("e", "i")}},""" +
            """{"done":{"count":1}},{"task":${row("d", "i", true)}}]"""
        val parts = listOf(
            part("""{"group":{"key":{"kind":"pinned"},"listName":null}}""", 1, 1),
            part("""{"heading":{"name":"overdue"}}""", 3, 1),
            part("""{"group":{"key":{"kind":"day","date":"2026-12-16","days":0},"listName":null}}""", 5, 1),
            part("""{"todayList":{"listId":"w","name":"Work","icon":{"kind":"lucide","name":"list"},"color":"violet","inbox":false}}""", 7, 1),
            part("""{"heading":{"name":"evening"}}""", 9, 1),
            part("""{"done":{"count":1}}""", 11, 1),
        )
        val json = JSONObject(
            """{"screen":"today","today":"2026-12-16","options":${options(group = "due", done = "section")},"count":12,"doneCount":1,"from":0,""" +
                """"parts":[${parts.joinToString(",")}],"items":$items,"routines":[]}""",
        )
        val model = TodayModel.parse(json)
        assertTrue(model.windowed)
        assertEquals(listOf("pinned", "overdue", "day:2026-12-16", "list:w", "evening", "done"), model.groups.map { it.key })
        assertEquals(
            listOf(TodaySection.Pinned, TodaySection.Overdue, TodaySection.Group, TodaySection.List, TodaySection.Evening, TodaySection.Done),
            model.groups.map { it.section },
        )
        assertEquals("day", (model.groups[2].head as PartHead.Group).kind)
        assertEquals("Work", model.groups[3].name)
        assertEquals("due", model.options.group)
        assertEquals(1, model.doneCount)
        assertEquals(listOf("Task p", "Task o", "Task a", "Task b", "Task e", "Task d"), model.groups.map { it.rows.single().title })
    }

    /** A drag shows the lists without tasks and This Evening where the core puts them, each with its `drop`. */
    // @feature:tasks.drag-reorder
    @Test
    fun aDragShowsTheEmptyGroupsWithTheirDrops() {
        val json = JSONObject(
            """{"today":"2026-12-16","options":${options(done = "section")},"pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[{"key":{"kind":"list","id":"w"},"list":{"listId":"w","name":"Work","inbox":false},"rows":[${row("a", "w")}],"drop":{"list":"w"}}],""" +
                """"evening":[],"done":[${row("d", "w", true)}],"routines":[],""" +
                """"empty":[{"list":{"listId":"i","name":"Inbox","inbox":true},"drop":{"list":"i"},"before":1},""" +
                """{"list":null,"drop":"evening","before":2}]}""",
        )
        val model = TodayModel.parse(json)
        assertEquals(listOf("overdue", "list:w", "done"), model.groups.map { it.key })
        val drag = model.dragging()
        assertEquals(listOf("overdue", "list:i", "list:w", "evening", "done"), drag.groups.map { it.key })
        assertTrue(drag.groups[1].inbox && drag.groups[1].rows.isEmpty())
        assertEquals("""{"list":"i"}""", drag.drops["list:i"].toString())
        assertEquals("""{"list":"w"}""", drag.drops["list:w"].toString())
        assertEquals("evening", drag.drops["evening"])
        // Slots under every heading that takes a drop but the one it came from: not Overdue's, nor Completed's.
        val items = drag.groups.mapIndexed { i, g -> LaidOut("head:" + g.key, i * 100, i * 100 + 40) }
        assertEquals(listOf("list:i", "evening"), todaySlots(drag, "list:w", items).map { it.part })
        assertEquals(listOf("list:i", "list:w", "evening"), todaySlots(drag, "overdue", items).map { it.part })
    }
}
