package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What a day's chip is (crates/ensydo-core/src/screens/calendar_page.rs `ItemKind`). */
enum class ItemKind { Event, Task, Deadline, Ghost }

/** A chip in a day: facts the shell draws (the core decides which, in what order). */
@Immutable
data class MonthItem(
    val key: String,
    val kind: ItemKind,
    val taskId: String?,
    /** The task's list, where its card opens; null for an event. */
    val listId: String? = null,
    /** '' when it has none: the shell shows "Untitled". */
    val title: String,
    /** A list's or calendar's stored colour; null: neutral. */
    val color: String?,
    val free: Boolean,
    /** Struck through and faded: a completed task or a declined event. */
    val done: Boolean,
    /** A deadline due today or past: in the today colour. */
    val due: Boolean,
    /** Its list may only be looked at: nothing to tick, nothing to drag. */
    val lookOnly: Boolean = false,
) {
    /** The task that may be ticked, dragged and moved from here; null for the rest. */
    val changeable: String? get() = taskId?.takeIf { kind == ItemKind.Task && !lookOnly }
}

/** A bar across a week's days. */
@Immutable
data class MonthBar(
    val key: String,
    val start: Int,
    val end: Int,
    val line: Int,
    val cutStart: Boolean,
    val cutEnd: Boolean,
    val title: String,
    val color: String?,
    val free: Boolean,
    /** The task's id; null for an event. */
    val taskId: String?,
    /** The task's list; null for an event. */
    val listId: String? = null,
    /** Its list may only be looked at. */
    val lookOnly: Boolean = false,
) {
    /** Whether it's drawn over the week's day [column]. */
    fun over(column: Int) = column in start..end
}

@Immutable
data class MonthDay(
    val date: String,
    val day: Int,
    val inMonth: Boolean,
    val today: Boolean,
    /** The lines of the bars over this day, ascending. */
    val barLines: List<Int>,
    /** Its first items (the core sends at most 12). */
    val items: List<MonthItem>,
    /** The items and bars over it the core left out: they count in its "+n". */
    val more: Int = 0,
)

@Immutable
data class MonthWeek(val days: List<MonthDay>, val bars: List<MonthBar>)

/**
 * The calendar's month as the core publishes it (`CalendarMonth`): its weeks with each day's
 * chips in order and each week's bars. The shell names the month and the weekdays and shows as
 * many chips as a row has room for.
 */
@Immutable
data class CalendarModel(
    /** `YYYY-MM`. */
    val month: String,
    val prev: String,
    val next: String,
    val thisMonth: String,
    val today: String,
    /** When the day changes (ms): the view model sends the core a `tick` then. */
    val nextDayAt: Long?,
    /** The columns' weekdays, 0 Sunday. */
    val weekdays: List<Int>,
    val weeks: List<MonthWeek>,
) {
    companion object {
        fun parse(json: JSONObject): CalendarModel {
            val weeks = json.getJSONArray("weeks").objects().map { w ->
                MonthWeek(
                    days = w.getJSONArray("days").objects().map { d ->
                        MonthDay(
                            date = d.getString("date"),
                            day = d.getInt("day"),
                            inMonth = d.getBoolean("inMonth"),
                            today = d.getBoolean("today"),
                            barLines = d.getJSONArray("barLines").ints(),
                            items = d.getJSONArray("items").objects().map(::itemOf),
                            more = d.optInt("more", 0),
                        )
                    },
                    bars = w.getJSONArray("bars").objects().map(::barOf),
                )
            }
            return CalendarModel(
                month = json.getString("month"),
                prev = json.getString("prev"),
                next = json.getString("next"),
                thisMonth = json.getString("thisMonth"),
                today = json.getString("today"),
                nextDayAt = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt"),
                weekdays = json.getJSONArray("weekdays").ints(),
                weeks = weeks,
            )
        }

        /** One of the core's `MonthItem`s. */
        internal fun itemOf(i: JSONObject) = MonthItem(
            key = i.getString("key"),
            kind = kindOf(i.getString("kind")),
            taskId = i.text("taskId"),
            listId = i.text("listId"),
            title = i.getString("title"),
            color = i.text("color"),
            free = i.getBoolean("free"),
            done = i.getBoolean("done"),
            due = i.getBoolean("due"),
            lookOnly = i.optBoolean("lookOnly"),
        )

        /** One of the core's `MonthBar`s. */
        internal fun barOf(b: JSONObject) = MonthBar(
            key = b.getString("key"),
            start = b.getInt("start"),
            end = b.getInt("end"),
            line = b.getInt("line"),
            cutStart = b.getBoolean("cutStart"),
            cutEnd = b.getBoolean("cutEnd"),
            title = b.getString("title"),
            color = b.text("color"),
            free = b.getBoolean("free"),
            taskId = b.text("taskId"),
            listId = b.text("listId"),
            lookOnly = b.optBoolean("lookOnly"),
        )

        /** A kind this app doesn't know (a newer core's) fails the parse, as a missing field does. */
        private fun kindOf(kind: String): ItemKind =
            ItemKind.entries.firstOrNull { it.name.equals(kind, ignoreCase = true) } ?: throw JSONException("kind $kind")

        internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)

        private fun JSONArray.ints(): List<Int> = (0 until length()).map(::getInt)

        /** A string field, or null when it's missing or null. */
        internal fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)
    }
}
