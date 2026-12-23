package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.objects
import org.json.JSONObject

// @feature:calendar.plan-mode
// Plan mode's models as the core writes them (`crates/ensydo-core/src/screens/calendar_plan.rs`):
// parsed only.

/** The core's key for To schedule. */
internal const val PLAN_KEY = """{"screen":"calendarPlan"}"""

/** A free stretch of a day, minutes from midnight (end exclusive). */
@Immutable
data class PlanGap(val start: Int, val end: Int)

/** A day's Plan mode facts (the core's `DayPlan`): today and after. */
@Immutable
data class DayPlan(
    /** Minutes booked by timed tasks and events (not those marked free). */
    val booked: Int,
    /** Free stretches within its planning hours, from now today. */
    val gaps: List<PlanGap>,
    /** Schedule shows them (today and the two days after). */
    val soon: Boolean,
) {
    companion object {
        fun of(day: JSONObject): DayPlan? = day.optJSONObject("plan")?.let { p ->
            DayPlan(
                booked = p.getInt("booked"),
                gaps = p.getJSONArray("gaps").objects().map { PlanGap(it.getInt("start"), it.getInt("end")) },
                soon = p.optBoolean("soon"),
            )
        }
    }
}

/** A task To schedule offers. */
@Immutable
data class PlanTask(
    val id: String,
    val title: String,
    val listId: String,
    /** Its start day when that's past. */
    val overdue: String? = null,
    /** How long it takes (minutes). */
    val duration: Int? = null,
)

/**
 * To schedule (the core's `CalendarPlan`): overdue tasks, then those without a date; [today] is
 * the core's (the app's time zone), which days are named from.
 */
@Immutable
data class CalendarPlanModel(val tasks: List<PlanTask>, val count: Int, val today: String? = null) {
    companion object {
        fun parse(json: JSONObject) = CalendarPlanModel(
            tasks = json.getJSONArray("tasks").objects().map { t ->
                PlanTask(
                    id = t.getString("id"),
                    title = t.optString("title"),
                    listId = t.optString("listId"),
                    overdue = t.optString("overdue").ifEmpty { null },
                    duration = if (t.has("duration")) t.getInt("duration") else null,
                )
            },
            count = json.getInt("count"),
            today = json.optString("today").ifEmpty { null },
        )
    }
}
