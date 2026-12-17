package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** When an event happens, seen from a day (the details: its first; Today's rows: today) (crates/ensydo-core/src/screens/calendar_event.rs `EventTime`). */
sealed interface EventTime {
    data object AllDay : EventTime

    data class Until(val day: String, val days: Long, val thisYear: Boolean) : EventTime

    data class Between(val start: Int, val end: Int) : EventTime

    data class At(val start: Int) : EventTime

    data class From(val start: Int) : EventTime

    /** Began on an earlier day, ends at [end] ("until 11:00"): Today's rows only. */
    data class UntilTime(val end: Int) : EventTime
}

/** An external calendar's event as its details show it: the core's `calendarEvent` screen. */
@Immutable
data class CalendarEventModel(
    val key: String,
    /** '' when it has none: the shell shows "Untitled". */
    val title: String,
    /** The calendar's name. */
    val calendar: String,
    /** The calendar's stored colour; null: neutral. */
    val color: String?,
    /** The day it starts, and days from today to it. */
    val date: String,
    val days: Long,
    val thisYear: Boolean,
    val time: EventTime,
    val tentative: Boolean,
    /** The user's own answer as a guest: `yes`, `no`, `maybe` or `pending`. */
    val answer: String?,
    val joinUrl: String?,
    val location: String?,
    val description: String?,
    /** Its link, when it isn't the call's. */
    val url: String?,
) {
    companion object {
        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)

        internal fun timeOf(t: JSONObject): EventTime = when (val kind = t.getString("kind")) {
            "allDay" -> EventTime.AllDay
            "until" -> EventTime.Until(t.getString("day"), t.getLong("days"), t.getBoolean("thisYear"))
            "between" -> EventTime.Between(t.getInt("start"), t.getInt("end"))
            "at" -> EventTime.At(t.getInt("start"))
            "from" -> EventTime.From(t.getInt("start"))
            "untilTime" -> EventTime.UntilTime(t.getInt("end"))
            // A kind this app doesn't know (a newer core's) fails the parse, as a missing field does.
            else -> throw org.json.JSONException("unknown event time $kind")
        }

        fun parse(json: JSONObject) = CalendarEventModel(
            key = json.getString("key"),
            title = json.getString("title"),
            calendar = json.getString("calendar"),
            color = json.text("color"),
            date = json.getString("date"),
            days = json.getLong("days"),
            thisYear = json.getBoolean("thisYear"),
            time = timeOf(json.getJSONObject("time")),
            tentative = json.getBoolean("tentative"),
            answer = json.text("answer"),
            joinUrl = json.text("joinUrl"),
            location = json.text("location"),
            description = json.text("description"),
            url = json.text("url"),
        )
    }
}
