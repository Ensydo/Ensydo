package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.objects
import org.json.JSONObject

/** A routine the calendar's rings count (the core's `calendar_rings::RingRoutine`). */
// @feature:calendar.routine-rings
@Immutable
data class RingRoutine(val id: String, val name: String, val icon: String, val color: String?, val chore: Boolean) {
    companion object {
        fun parse(o: JSONObject) = RingRoutine(
            id = o.getString("id"),
            name = o.optString("name"),
            icon = o.optString("icon"),
            color = o.optString("color").takeIf { !o.isNull("color") && it.isNotEmpty() },
            chore = o.optBoolean("chore"),
        )

        /** The screen's `routines` (none when it has none). */
        fun listOf(json: JSONObject): List<RingRoutine> = json.optJSONArray("routines")?.objects()?.map(::parse).orEmpty()
    }
}

/**
 * A day's ring (the core's `DayRing`): how the day went for each of the screen's routines, in
 * their order, how many are done and how many count (a segment each).
 */
// @feature:calendar.routine-rings
@Immutable
data class DayRing(val states: List<String>, val done: Int, val count: Int) {
    companion object {
        /** A day's `ring`, or null when it has none (after today, no routine shown). */
        fun of(day: JSONObject): DayRing? = day.optJSONObject("ring")?.let { r ->
            val s = r.getJSONArray("states")
            DayRing(List(s.length()) { s.getString(it) }, r.getInt("done"), r.getInt("count"))
        }
    }
}

