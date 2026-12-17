package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/**
 * Settings › Calendars over the core's `calendars` screen. A link is tried by the core before
 * it's added or saved (`tryCalendar`: the screen's `check`); a calendar's settings are the calendar
 * feature's `update`. Remove is [com.ensydo.nativeapp.AppViewModel.removeCalendar] (its toast).
 */
class CalendarsViewModel(screens: ScreenSource) : ScreenViewModel<CalendarsModel>(screens, Route.Calendars.coreKey) {
    override fun parse(json: JSONObject) = CalendarsModel.parse(json)

    /** Add calendar: the core tries [url] and adds it as [name] (empty: the feed's) in [color]. */
    // @feature:calendars.add-ics
    fun add(url: String, name: String, color: String) = screens.send {
        screensEvent("tryCalendar").put("url", url).put("then", "add").put("name", name).put("color", color)
    }

    /** Change link: the core tries [url] and saves it as calendar [id]'s. */
    // @feature:calendars.manage
    fun relink(id: String, url: String) = screens.send {
        screensEvent("tryCalendar").put("url", url).put("then", "link").put("id", id)
    }

    /** The form closed: its check is forgotten (an answer still on its way adds nothing). */
    fun forgetCheck() = screens.send { screensEvent("forgetCalendarCheck") }

    /** Calendar [id]'s settings: only what's given ([CalendarChange]). */
    // @feature:calendars.manage
    fun change(id: String, change: CalendarChange) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "update").put("now", now).put("id", id).put("changes", change.toJson())
        }
    }

    /** Refresh now: calendar [id], or every shown one (null). */
    // @feature:calendars.manage
    fun refresh(id: String?) = screens.send {
        screensEvent("refreshCalendars").also { if (id != null) it.put("id", id) }
    }

    private fun screensEvent(name: String) = JSONObject().put("feature", "screens").put("event", name)
}

/** A change to a calendar's settings (the core's `CalendarChanges`): one field each. */
sealed interface CalendarChange {
    data class Name(val name: String) : CalendarChange

    data class Color(val color: String) : CalendarChange

    /** Show (else hidden: not fetched or shown). */
    data class Show(val on: Boolean) : CalendarChange

    data class InToday(val on: Boolean) : CalendarChange

    /** When its events notify: a [NotifyChoice.value]. */
    // @feature:calendars.notifications
    data class Notify(val value: String) : CalendarChange

    /** All-day events notify too. */
    // @feature:calendars.notifications
    data class NotifyAllDay(val on: Boolean) : CalendarChange

    fun toJson(): JSONObject = when (this) {
        is Name -> JSONObject().put("name", name)
        is Color -> JSONObject().put("color", color)
        is Show -> JSONObject().put("hidden", !on)
        is InToday -> JSONObject().put("inToday", on)
        is Notify -> JSONObject().put("notify", value)
        is NotifyAllDay -> JSONObject().put("notifyAllDay", on)
    }
}
