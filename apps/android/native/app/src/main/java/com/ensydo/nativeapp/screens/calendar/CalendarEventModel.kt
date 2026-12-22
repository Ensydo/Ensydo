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

/** A guest of an event (or its organizer): a name, their mailto: link, their answer. */
@Immutable
data class EventGuest(val name: String, val mail: String?, val status: String?, val organizer: Boolean)

/** A piece of an event's description: text, a link when [href] is set. */
@Immutable
data class DescPart(val text: String, val href: String?)

/** A file attached to an event, by its link. */
@Immutable
data class EventAttachment(val name: String, val url: String)

/** What "Add to calendar" hands a calendar app (epoch ms; all-day ones at UTC midnight). */
@Immutable
data class AddToCalendar(
    val title: String,
    val allDay: Boolean,
    val begin: Long,
    val end: Long,
    val location: String?,
    val description: String?,
    val url: String?,
)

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
    /** The call's service ("Zoom", "Google Meet"): "Join Zoom". */
    val joinService: String?,
    val location: String?,
    /** Where the place opens: its map (or its own link). */
    val locationUrl: String?,
    val organizer: EventGuest?,
    /** The guests other than the organizer. */
    val guests: List<EventGuest>,
    /** How many said yes, no and maybe. */
    val yes: Int,
    val no: Int,
    val maybe: Int,
    /** What it says, its links found and its HTML read: empty when nothing. */
    val description: List<DescPart>,
    val attachments: List<EventAttachment>,
    /** Its link, when it isn't the call's. */
    val url: String?,
    val add: AddToCalendar,
) {
    companion object {
        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)

        private fun guestOf(g: JSONObject) = EventGuest(g.getString("name"), g.text("mail"), g.text("status"), g.getBoolean("organizer"))

        private fun <T> JSONObject.list(key: String, item: (JSONObject) -> T): List<T> {
            val a = getJSONArray(key)
            return List(a.length()) { item(a.getJSONObject(it)) }
        }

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
            joinService = json.text("joinService"),
            location = json.text("location"),
            locationUrl = json.text("locationUrl"),
            organizer = if (json.isNull("organizer")) null else guestOf(json.getJSONObject("organizer")),
            guests = json.list("guests", ::guestOf),
            yes = json.getJSONObject("answers").getInt("yes"),
            no = json.getJSONObject("answers").getInt("no"),
            maybe = json.getJSONObject("answers").getInt("maybe"),
            description = json.list("description") { DescPart(it.getString("text"), it.optString("href").ifEmpty { null }) },
            attachments = json.list("attachments") { EventAttachment(it.getString("name"), it.getString("url")) },
            url = json.text("url"),
            add = json.getJSONObject("add").let { a ->
                AddToCalendar(
                    a.getString("title"), a.getBoolean("allDay"), a.getLong("begin"), a.getLong("end"),
                    a.text("location"), a.text("description"), a.text("url"),
                )
            },
        )
    }
}
