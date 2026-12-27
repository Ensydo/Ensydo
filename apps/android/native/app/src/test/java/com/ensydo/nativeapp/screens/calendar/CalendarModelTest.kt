package com.ensydo.nativeapp.screens.calendar

import org.json.JSONException
import org.json.JSONObject
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The calendar's month as the core sends it (src/test/resources/calendar-month.json, written by
 * crates/ensydo-core/tests/screens_calendar_page.rs): parsed as it is, nothing reordered.
 */
@RunWith(RobolectricTestRunner::class)
class CalendarModelTest {
    private val model = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))

    private fun day(date: String) = model.weeks.flatMap { it.days }.single { it.date == date }

    @Test
    fun theMonthIsItsWholeWeeks() {
        assertEquals("2026-12", model.month)
        assertEquals("2026-12", model.thisMonth)
        assertEquals("2026-12-15", model.today)
        assertEquals(listOf(1, 2, 3, 4, 5, 6, 0), model.weekdays)
        assertEquals(5, model.weeks.size)
        assertTrue(model.weeks.all { it.days.size == 7 })
        val first = model.weeks[0].days[0]
        assertEquals(listOf("2026-11-30", "30", "false"), listOf(first.date, first.day.toString(), first.inMonth.toString()))
        assertTrue(day("2026-12-15").today)
        // Midnight in Berlin, when the view model ticks.
        assertEquals(1_797_375_600_000L, model.nextDayAt)
    }

    @Test(expected = JSONException::class)
    fun aKindThisAppDoesntKnowFailsTheParse() {
        val json = javaClass.getResource("/calendar-month.json")!!.readText().replace("\"kind\": \"ghost\"", "\"kind\": \"ring\"")
        CalendarModel.parse(JSONObject(json))
    }

    @Test
    fun aDaysItemsKeepTheCoresOrderAndLooks() {
        val items = day("2026-12-15").items
        assertEquals(listOf("Review PR", "Call mom", "Water the plants", "Team sync", "Lunch with Sam"), items.map { it.title })
        assertEquals(listOf(ItemKind.Task, ItemKind.Task, ItemKind.Ghost, ItemKind.Event, ItemKind.Event), items.map { it.kind })
        assertNull(items[1].color)
        assertEquals("violet", items[3].color)
        assertTrue(day("2026-12-01").items.single { it.title == "Pay rent" }.done)
        val deadline = day("2026-12-11").items.single()
        assertEquals(ItemKind.Deadline, deadline.kind)
        assertTrue(deadline.due)
    }

    @Test
    fun barsCrossTheWeekAndCarryOn() {
        val conference = model.weeks[0].bars.single()
        assertEquals(listOf(2, 3, 0), listOf(conference.start, conference.end, conference.line))
        assertEquals("conf", conference.taskId)
        assertEquals(listOf(0), day("2026-12-02").barLines)
        val ski = model.weeks[4].bars.single()
        assertNull(ski.taskId)
        assertTrue(ski.cutStart && !ski.cutEnd)
        assertTrue(model.weeks[3].bars.single().cutEnd)
    }

    /** A repeat has the sign it has in lists and in When, not the routines' (VlLMJCWB). */
    // @feature:calendar.repeats
    @Test
    fun aRepeatHasTheListsSign() {
        val ghost = MonthItem("g", ItemKind.Ghost, "t", title = "Yoga", color = null, free = false, done = false, due = false)
        assertEquals(LucidePaths.RefreshCw, lookOf(EnsydoColors(dark = false), ghost).icon)
    }
}
