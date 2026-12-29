package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.Columns
import com.ensydo.nativeapp.ui.columnsOf
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A week in a wide window: as many days as fit, round the ones that were in view (A8eExgIn). */
class CalendarFitTest {
    private fun item(id: String) = MonthItem(id, ItemKind.Task, id, null, id, null, free = false, done = false, due = false)

    /** [count] days from [from], today the 28th (a Monday), with task `t` at nine on [task]. */
    private fun run(from: String, count: Int, task: String? = null): CalendarDaysModel {
        val dates = List(count) { LocalDate.parse(from).plusDays(it.toLong()).toString() }
        return CalendarDaysModel(
            from, "", "", TODAY, null, bars = emptyList(),
            days = dates.map { d ->
                DaysDay(d, d.takeLast(2).toInt(), 0, d == TODAY, emptyList(), emptyList(), if (d == task) listOf(DayBlock(item("t"), 540, 600, false, 0, 1)) else emptyList())
            },
        )
    }

    private fun wide(list: Int) = Columns(2, list.dp, 400.dp)

    // @feature:calendar.views
    @Test
    fun aWeekShowsTheDaysThatFit() {
        assertEquals(listOf(3, 5, 5, 7), listOf(439, 440, 619, 620).map { CalendarRange.Week.fit(wide(it)) })
        // A phone's week is whole, and what's named by its days has them.
        assertEquals(7, CalendarRange.Week.fit(columnsOf(411.dp, 915.dp, 1f, taskOpen = true)))
        assertEquals(3, CalendarRange.ThreeDays.fit(wide(900)))
        assertEquals(1, CalendarRange.Day.fit(wide(300)))
        assertEquals(14, CalendarRange.Schedule.fit(wide(300)))
    }

    @Test
    fun cutDownItStartsTodayOrShowsTheOpenTasksDay() {
        assertEquals(null, refit(run(TODAY, 7), 3, null))
        assertEquals(null, refit(run(TODAY, 7, task = "2026-12-30"), 3, "t"))
        assertEquals("2026-12-31", refit(run(TODAY, 7, task = "2026-12-31"), 3, "t"))
        // The last day in it: the run ends there.
        assertEquals("2027-01-01", refit(run(TODAY, 7, task = "2027-01-03"), 3, "t"))
        // Another week: from its first day.
        assertEquals("2027-01-04", refit(run("2027-01-04", 7), 5, null))
        assertEquals("2027-01-08", refit(run("2027-01-04", 7, task = "2027-01-09"), 3, "t"))
    }

    // @feature:tasks.open-details
    @Test
    fun closingTheTaskBringsTheRunBack() {
        val fit = DaysFit(CalendarRange.Week, 5)
        val starts = mutableListOf<String?>()
        fit.shown = { run(TODAY, 5, task = "2027-01-01") }
        assertFalse(fit.turn(CalendarRange.Week, 5, null, starts::add))
        assertTrue(fit.turn(CalendarRange.Week, 3, "t", starts::add))
        fit.shown = { run("2026-12-30", 3, task = "2027-01-01") }
        assertTrue(fit.turn(CalendarRange.Week, 5, null, starts::add))
        assertEquals(listOf("2026-12-30", null), starts)
    }

    @Test
    fun aPageTurnedMeanwhileStays() {
        val fit = DaysFit(CalendarRange.Week, 7)
        val starts = mutableListOf<String?>()
        fit.shown = { run(TODAY, 7) }
        fit.turn(CalendarRange.Week, 3, "t", starts::add)
        fit.shown = { run("2027-01-06", 3) }
        fit.turn(CalendarRange.Week, 7, null, starts::add)
        assertEquals(listOf(null, "2027-01-06"), starts)
    }

    @Test
    fun anotherViewIsNotMovedByIt() {
        val fit = DaysFit(CalendarRange.Week, 7)
        fit.shown = { run("2027-01-04", 7) }
        assertFalse(fit.turn(CalendarRange.ThreeDays, 3, null) { error("moved") })
        assertFalse(fit.turn(CalendarRange.Week, 7, null) { error("moved") })
    }

    private companion object {
        const val TODAY = "2026-12-28"
    }
}
