package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A task as a calendar app takes it (`tasks.add-to-calendar`): the core's `task_calendar` reader,
 * the event for `CalendarContract`'s insert and the .ics file for the share sheet.
 */
@Immutable
data class TaskCalendarModel(
    val title: String,
    val description: String?,
    val allDay: Boolean,
    /** Its start and exclusive end in ms (an all-day one's dates at midnight UTC). */
    val begin: Long,
    val end: Long,
    /** The .ics file's text and its name. */
    val ics: String,
    val name: String,
) {
    companion object {
        /** The reader's input for task [id] at [now]. */
        fun input(id: String, now: Long): String = JSONObject().put("id", id).put("now", now).toString()

        fun parse(json: String): TaskCalendarModel = JSONObject(json).let {
            TaskCalendarModel(
                it.getString("title"),
                if (it.isNull("description")) null else it.optString("description"),
                it.getBoolean("allDay"),
                it.getLong("begin"),
                it.getLong("end"),
                it.getString("ics"),
                it.getString("name"),
            )
        }
    }
}
