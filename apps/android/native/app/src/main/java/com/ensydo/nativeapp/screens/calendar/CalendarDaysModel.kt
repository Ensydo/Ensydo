package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.barOf
import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.itemOf
import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.objects
import org.json.JSONObject

/** A timed item placed in its day's column (the core's `DayBlock`): minutes from midnight. */
data class DayBlock(
    val item: MonthItem,
    val start: Int,
    /** Exclusive; [start] for a point. */
    val end: Int,
    /** A time but no duration: a chip at its time, no length. */
    val point: Boolean,
    val column: Int,
    val columns: Int,
)

/** One day of a run (the core's `DaysDay`). */
data class DaysDay(
    val date: String,
    val day: Int,
    /** 0 = Sunday. */
    val weekday: Int,
    val today: Boolean,
    /** What covers it whole: tasks over several days, all-day events. */
    val spans: List<MonthItem>,
    /** Deadlines, tasks, done ones, repeats, in the core's order. */
    val untimed: List<MonthItem>,
    /** Timed items by start, placed. */
    val blocks: List<DayBlock>,
    /** Its routines' ring (today and before, while a routine shows), over [CalendarDaysModel.routines]. */
    val ring: DayRing? = null,
    /** Plan mode's booked hours and free stretches (today and after). */
    val plan: DayPlan? = null,
)

/**
 * The calendar's Day, 3 days or Schedule (`crates/ensydo-core/src/screens/calendar_days.rs`):
 * parsed only, everything in it is the core's.
 */
data class CalendarDaysModel(
    val from: String,
    val prev: String,
    val next: String,
    val today: String,
    val nextDayAt: Long?,
    /** When today's free stretches next move (epoch ms): a `tick` then too. */
    val planMovesAt: Long? = null,
    /** The bars over the run's days, as the month's per week. */
    val bars: List<MonthBar>,
    val days: List<DaysDay>,
    /** The routines the days' rings count, in their order. */
    val routines: List<RingRoutine> = emptyList(),
) {
    companion object {
        fun parse(json: JSONObject): CalendarDaysModel = CalendarDaysModel(
            from = json.getString("from"),
            prev = json.getString("prev"),
            next = json.getString("next"),
            today = json.getString("today"),
            nextDayAt = if (json.has("nextDayAt") && !json.isNull("nextDayAt")) json.getLong("nextDayAt") else null,
            planMovesAt = if (json.has("planMovesAt") && !json.isNull("planMovesAt")) json.getLong("planMovesAt") else null,
            bars = json.getJSONArray("bars").objects().map(::barOf),
            days = json.getJSONArray("days").objects().map { d ->
                DaysDay(
                    date = d.getString("date"),
                    day = d.getInt("day"),
                    weekday = d.getInt("weekday"),
                    today = d.getBoolean("today"),
                    spans = d.getJSONArray("spans").objects().map(::itemOf),
                    untimed = d.getJSONArray("untimed").objects().map(::itemOf),
                    blocks = d.getJSONArray("blocks").objects().map { b ->
                        DayBlock(
                            item = itemOf(b.getJSONObject("item")),
                            start = b.getInt("start"),
                            end = b.getInt("end"),
                            point = b.getBoolean("point"),
                            column = b.getInt("column"),
                            columns = b.getInt("columns"),
                        )
                    },
                    ring = DayRing.of(d),
                    plan = DayPlan.of(d),
                )
            },
            routines = RingRoutine.listOf(json),
        )
    }
}
