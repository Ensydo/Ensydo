package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.dates.ReminderWord
import org.json.JSONObject

/**
 * Settings › Calendars (the core's `CalendarsScreen`, crates/ensydo-core/src/screens/calendars.rs):
 * the subscribed calendars in the sidebar's order with how their fetching goes, a new one's
 * colour, and the link tried in the add or Change link form.
 */
@Immutable
data class CalendarsModel(
    val calendars: List<CalendarItem>,
    /** Some shown calendar is being fetched. */
    val refreshing: Boolean,
    /** A new calendar's colour (`freeColor`). */
    val freshColor: String,
    /** The form's link, tried; null while no form has tried one. */
    val check: CalendarCheck?,
    /** A calendar's notification choices, in Settings' order (the core's `notifyChoices`). */
    val notifyChoices: List<NotifyChoice> = emptyList(),
    /** When all-day events notify on their first day, `HH:MM` (`ALL_DAY_AT`). */
    val allDayAt: String = "09:00",
) {
    companion object {
        fun parse(json: JSONObject): CalendarsModel {
            val list = json.getJSONArray("calendars")
            return CalendarsModel(
                calendars = List(list.length()) { CalendarItem.parse(list.getJSONObject(it)) },
                refreshing = json.getBoolean("refreshing"),
                freshColor = json.getString("freshColor"),
                check = json.optJSONObject("check")?.let(CalendarCheck::parse),
                notifyChoices = json.optJSONArray("notifyChoices")?.let { a -> List(a.length()) { NotifyChoice.parse(a.getJSONObject(it)) } }.orEmpty(),
                allDayAt = json.optString("allDayAt").ifEmpty { "09:00" },
            )
        }
    }
}

/** A calendar with how its fetching goes (the core's `CalendarStatus`). */
@Immutable
data class CalendarItem(
    val id: String,
    val name: String,
    /** A palette name or `hue:…`. */
    val color: String,
    /** Its link as stored (may hold a token or a password: only the Change link field shows it). */
    val url: String,
    /** Its link short, as the row shows it (`shortCalendarUrl`). */
    val shortUrl: String,
    val hidden: Boolean,
    val inToday: Boolean,
    /** The last fetch's error code (`upstream:404`, `timeout`…), null if it worked. */
    val error: String?,
    /** Being fetched now. */
    val loading: Boolean,
    /** Fetched at least once. */
    val fetched: Boolean,
    /** How long ago it was last fetched; null under a minute or never ([fetched] says which). */
    val updatedAgo: Ago?,
    /** When its events notify: a [NotifyChoice.value] (`off` unless set). */
    val notify: String = "off",
    /** All-day events notify too. */
    val notifyAllDay: Boolean = true,
) {
    companion object {
        fun parse(o: JSONObject) = CalendarItem(
            id = o.getString("id"),
            name = o.getString("name"),
            color = o.getString("color"),
            url = o.getString("url"),
            shortUrl = o.getString("shortUrl"),
            hidden = o.getBoolean("hidden"),
            inToday = o.getBoolean("inToday"),
            error = o.optString("error").takeIf { !o.isNull("error") && it.isNotEmpty() },
            loading = o.getBoolean("loading"),
            fetched = !o.isNull("fetchedAt"),
            updatedAgo = o.optJSONObject("updatedAgo")?.let(Ago::parse),
            notify = o.optString("notify", "off"),
            notifyAllDay = o.optBoolean("notifyAllDay", true),
        )
    }
}

/**
 * One of a calendar's notification choices (the core's `NotifyChoice`): what's stored (`off`,
 * `alarms`, `0` at the start, minutes before), and [before] how the minutes are said.
 */
// @feature:calendars.notifications
@Immutable
data class NotifyChoice(val value: String, val before: ReminderWord?) {
    companion object {
        fun parse(o: JSONObject) = NotifyChoice(
            value = o.getString("value"),
            before = o.optJSONObject("before")?.let { w ->
                ReminderWord(w.getString("kind"), w.optInt("amount"), w.optString("unit", "minute"), w.optString("time").takeIf { !w.isNull("time") && it.isNotEmpty() })
            },
        )
    }
}

/** A link tried before it's added or saved (the core's `CalendarCheck`). */
@Immutable
data class CalendarCheck(
    /** The calendar whose link it is; null: a new calendar. */
    val id: String?,
    /** "Checking…". */
    val checking: Boolean,
    /** Why it can't be used (`invalid_url`, `offline`, a fetch's code). */
    val error: String?,
    /** It worked and is written: the form closes. */
    val done: Boolean,
) {
    companion object {
        fun parse(o: JSONObject) = CalendarCheck(
            id = o.optString("id").takeIf { !o.isNull("id") && it.isNotEmpty() },
            checking = o.getBoolean("checking"),
            error = o.optString("error").takeIf { !o.isNull("error") && it.isNotEmpty() },
            done = o.getBoolean("done"),
        )
    }
}
