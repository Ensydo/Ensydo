package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** What a tap on a day of the month does (the core's `MonthTap`). */
enum class MonthTap {
    /** It cycles done, skipped, nothing: [Taps.day]. */
    Cycle,

    /** It opens the day's Add sheet. */
    Edit,
}

/** The hint under the month (the core's `Hint`). */
enum class MonthHint { Plain, Count }

/** A day of a routine's month (the core's `MonthDay`). */
@Immutable
data class MonthDay(
    val date: String,
    val day: Int,
    val state: String,
    val pie: Int?,
    val ahead: Boolean,
    val today: Boolean,
    /** Its number goes on the fill's ink. */
    val onFill: Boolean,
    /** Null: not a button. */
    val tap: MonthTap?,
    /** Whom a done day is credited to (a chore in a list). */
    val face: PersonAvatar?,
    /** Days from today (0 today, -1 yesterday): for its label. */
    val days: Long = 0,
    /** A part-done day: how much of [need], for its label. */
    val amount: Double? = null,
    val need: Double? = null,
)

/** A routine's month calendar (the core's `{"screen":"routineMonth",…}`). */
@Immutable
data class RoutineMonthModel(
    /** `YYYY-MM`. */
    val month: String,
    val thisYear: Boolean,
    /** The month's name and its buttons show. */
    val nav: Boolean,
    val prev: String,
    /** Null: this is today's month. */
    val next: String?,
    /** The header's weekdays, 0 = Sunday, in order. */
    val weekdays: List<Int>,
    /** Blanks before the 1st. */
    val pad: Int,
    val days: List<MonthDay>,
    val hint: MonthHint?,
) {
    companion object {
        fun parse(json: JSONObject): RoutineMonthModel {
            val days = json.optJSONArray("days") ?: JSONArray()
            val weekdays = json.optJSONArray("weekdays") ?: JSONArray()
            return RoutineMonthModel(
                month = json.getString("month"),
                thisYear = json.optBoolean("thisYear", true),
                nav = json.optBoolean("nav"),
                prev = json.getString("prev"),
                next = if (json.isNull("next")) null else json.optString("next").ifEmpty { null },
                weekdays = List(weekdays.length()) { weekdays.getInt(it) },
                pad = json.optInt("pad"),
                days = List(days.length()) { day(days.getJSONObject(it)) },
                hint = when (json.optString("hint")) {
                    "plain" -> MonthHint.Plain
                    "count" -> MonthHint.Count
                    else -> null
                },
            )
        }

        private fun day(d: JSONObject): MonthDay {
            val face = d.optJSONObject("face")?.getJSONObject("avatar")
            val of = d.optJSONObject("of")
            return MonthDay(
                date = d.getString("date"),
                day = d.getInt("day"),
                state = d.getString("state"),
                pie = if (d.has("pie")) d.getInt("pie") else null,
                ahead = d.optBoolean("ahead"),
                today = d.optBoolean("today"),
                onFill = d.optBoolean("onFill"),
                tap = when (d.optString("tap")) {
                    "cycle" -> MonthTap.Cycle
                    "edit" -> MonthTap.Edit
                    else -> null
                },
                face = face?.let { PersonAvatar(Pictures.decode(if (it.isNull("picture")) null else it.getString("picture")), it.getString("color"), it.optString("letters")) },
                days = d.optLong("days"),
                amount = of?.getDouble("amount"),
                need = of?.getDouble("need"),
            )
        }
    }
}
