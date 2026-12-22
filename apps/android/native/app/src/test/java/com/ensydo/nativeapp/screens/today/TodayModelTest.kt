package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayModelTest {
    private fun row(id: String, list: String, done: Boolean = false) =
        """{"id":"$id","listId":"$list","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    /** As the core writes it (screens/today.rs): the web's order, empty sections left out. */
    @Test
    fun readsTheSectionsInTheWebsOrder() {
        val json = JSONObject(
            """{"screen":"today","today":"2026-12-16","nextDayAt":1,"pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[{"listId":"i","name":"Inbox","rows":[${row("a", "i")},${row("b", "i")}]}],""" +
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

    /** A drag shows the lists without tasks and This Evening where the core puts them, each with its `drop`. */
    // @feature:tasks.drag-reorder
    @Test
    fun aDragShowsTheEmptyGroupsWithTheirDrops() {
        val json = JSONObject(
            """{"today":"2026-12-16","pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[{"listId":"w","name":"Work","rows":[${row("a", "w")}],"drop":{"list":"w"}}],""" +
                """"evening":[],"done":[${row("d", "w", true)}],"routines":[],""" +
                """"empty":[{"list":{"listId":"i","name":"Inbox","inbox":true,"rows":[],"drop":{"list":"i"}},"drop":{"list":"i"},"before":1},""" +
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
