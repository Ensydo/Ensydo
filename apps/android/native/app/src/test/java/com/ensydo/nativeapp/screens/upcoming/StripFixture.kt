package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarDaysModel
import com.ensydo.nativeapp.screens.calendar.CalendarModel
import com.ensydo.nativeapp.screens.calendar.DaysDay
import com.ensydo.nativeapp.screens.calendar.ItemKind
import com.ensydo.nativeapp.screens.calendar.MonthDay
import com.ensydo.nativeapp.screens.calendar.MonthItem
import com.ensydo.nativeapp.screens.calendar.MonthWeek
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.today.TodayEvents
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.TemporalAdjusters

/** The week strip's core for tests: weeks from Monday around Tuesday 2026-12-15, with [planned] on their days. */
internal object StripFixture {
    val today: LocalDate = LocalDate.parse("2026-12-15")

    private fun item(date: String, i: Int, kind: ItemKind, done: Boolean = false) =
        MonthItem("$date/$i", kind, if (kind == ItemKind.Event) null else "$date/$i", null, "Item $i", null, free = false, done = done, due = false)

    /** What's planned: the list's tasks, an event past the week ahead, tasks in January, and a done task on the 14th. */
    fun planned(date: String): List<MonthItem> = when (date) {
        "2026-12-14" -> listOf(item(date, 0, ItemKind.Task, done = true), item(date, 1, ItemKind.Task))
        "2026-12-16", "2026-12-18" -> List(12) { item(date, it, ItemKind.Task) }
        "2026-12-19" -> listOf(item(date, 0, ItemKind.Ghost))
        "2026-12-29" -> listOf(item(date, 0, ItemKind.Event))
        "2027-01-05" -> List(2) { item(date, it, ItemKind.Task) }
        else -> emptyList()
    }

    fun week(from: String?): CalendarDaysModel {
        val first = (from?.let(LocalDate::parse) ?: today).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        return CalendarDaysModel(
            from = first.toString(),
            prev = first.minusDays(7).toString(),
            next = first.plusDays(7).toString(),
            today = today.toString(),
            nextDayAt = null,
            bars = emptyList(),
            days = List(7) { i ->
                val d = first.plusDays(i.toLong())
                DaysDay(d.toString(), d.dayOfMonth, d.dayOfWeek.value % 7, d == today, emptyList(), planned(d.toString()), emptyList())
            },
        )
    }

    /** A month in whole weeks, as the core lays it out. */
    fun month(key: String?): CalendarModel {
        val month = key?.let(YearMonth::parse) ?: YearMonth.from(today)
        val first = month.atDay(1).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val last = month.atEndOfMonth().with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY))
        val days = (0..last.toEpochDay() - first.toEpochDay()).map(first::plusDays)
        return CalendarModel(
            month = month.toString(),
            prev = month.minusMonths(1).toString(),
            next = month.plusMonths(1).toString(),
            thisMonth = YearMonth.from(today).toString(),
            today = today.toString(),
            nextDayAt = null,
            weekdays = listOf(1, 2, 3, 4, 5, 6, 0),
            weeks = days.chunked(7).map { week ->
                MonthWeek(
                    week.map { d ->
                        val all = planned(d.toString())
                        // The core sends the first few and how many more there are.
                        MonthDay(d.toString(), d.dayOfMonth, YearMonth.from(d) == month, d == today, emptyList(), all.take(10), maxOf(0, all.size - 10))
                    },
                    emptyList(),
                )
            },
        )
    }

    fun source(onCalendar: (String) -> Unit = {}) =
        StripSource(weekOf = { ScreenState.Ready(week(it)) }, monthOf = { ScreenState.Ready(month(it)) }, onCalendar = onCalendar)

    private fun head(date: LocalDate) = PartHead.Group("day", date.toString(), date.toEpochDay() - today.toEpochDay(), 0, null, null)

    private fun part(key: String, head: PartHead, rows: Int) =
        ListPart(key, head, List(rows) { PartRow(TaskRow("$key-$it", "Task $it of $key", false, "work"), 0) }, rows)

    /** [upcoming] with events on the 16th and the 17th, the 17th's its only ones. */
    fun withEvents(model: UpcomingModel = upcoming) = model.copy(
        events = UpcomingEvents(listOf(today.plusDays(1), today.plusDays(2)).map { ScheduleDay(it.toString(), it.toEpochDay() - today.toEpochDay(), TodayEvents(count = 1)) }, count = 2),
    )

    /** Upcoming on the 15th: Pinned, the 16th and the 18th with twelve tasks each, Later; the week's other days are empty. */
    val upcoming: UpcomingModel = run {
        val days = (0L..6L).map(today::plusDays)
        val with = listOf(days[1], days[3])
        UpcomingModel(
            today = today.toString(),
            parts = listOf(part("pinned", PartHead.Pinned, 1)) + with.map { part("day:$it", head(it), 12) } +
                part("later", PartHead.Group("later", null, 0, 0, null, null), 30),
            doneCount = 0,
            // Each before the first part that comes after it.
            slots = listOf(days[0] to 1, days[2] to 2, days[4] to 3, days[5] to 3, days[6] to 3).map { (d, at) -> at to part("day:$d", head(d), 0) },
            drops = days.associate { "day:$it" to it.toString() },
        )
    }
}
