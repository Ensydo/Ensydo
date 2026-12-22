package com.ensydo.nativeapp.nav

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.smart.lookKey
import org.json.JSONObject

/**
 * Where the app is: one value per screen. The top-level ones are the nav bar's and Settings';
 * the others open over them (a list, a task's card). A screen of the core's names its key in
 * [coreKey] (crates/ensydo-core/src/screens/mod.rs `ScreenKey`).
 */
@Immutable
sealed interface Route {
    /** The core's screen key for it, as JSON; null where the app draws it from elsewhere. */
    val coreKey: String? get() = null

    /** The testTag of the screen's root. */
    val tag: String

    data object Inbox : Top {
        override val tag = "route-inbox"
    }

    /** Today; [coreKey] without a look, [keyOf] with this device's (screens/smart `SmartLookStore`). */
    data object Today : Top {
        override val coreKey = """{"screen":"today"}"""
        override val tag = "route-today"

        /** The core's key for Today shown as [look] (`ScreenKey::Today`; the look omitted while empty). */
        fun keyOf(look: ListLook): String = lookKey(JSONObject().put("screen", "today"), look)
    }

    /** Upcoming; [coreKey] without a look, [keyOf] with this device's. */
    data object Upcoming : Top {
        override val coreKey = """{"screen":"upcoming"}"""
        override val tag = "route-upcoming"

        /** The core's key for Upcoming shown as [look] (`ScreenKey::Upcoming`; the look omitted while empty). */
        fun keyOf(look: ListLook): String = lookKey(JSONObject().put("screen", "upcoming"), look)
    }

    data object Routines : Top {
        override val coreKey = """{"screen":"routines"}"""
        override val tag = "route-routines"
    }

    /** The calendar, a month a page (opened from Browse, as the web's phone opens it from its tools). */
    data object Calendar : Top {
        override val coreKey = keyOf(null)
        override val tag = "route-calendar"

        /** The core's key for a month (`YYYY-MM`), or for this month's without one. */
        fun keyOf(month: String?) = if (month == null) {
            """{"screen":"calendar"}"""
        } else {
            """{"screen":"calendar","month":"$month"}"""
        }

        /** The core's key for an external calendar's event (its key on the calendar page). */
        fun eventKeyOf(key: String): String =
            org.json.JSONObject().put("screen", "calendarEvent").put("key", key).toString()

        /** The core's key for what the calendar shows (lists, deadlines, routines, calendars). */
        const val LAYERS_KEY = """{"screen":"calendarLayers"}"""

        /** The core's key for [count] days from [from] (`YYYY-MM-DD`), or from today without one. */
        fun daysKeyOf(from: String?, count: Int) = if (from == null) {
            """{"screen":"calendarDays","count":$count}"""
        } else {
            """{"screen":"calendarDays","from":"$from","count":$count}"""
        }
    }

    /** The Reminders tool (opened from Browse, as the web's tools have it): missed and coming up. */
    data object Reminders : Top {
        override val coreKey = """{"screen":"reminders"}"""
        override val tag = "route-reminders"
    }

    /** The archived lists (opened from Browse, as the web's Archive tool). */
    data object Archive : Bin {
        override val coreKey = """{"screen":"archive"}"""
        override val tag = "route-archive"
    }

    /** The lists in the trash (opened from Browse, as the web's Trash). */
    data object Trash : Bin {
        override val coreKey = """{"screen":"trash"}"""
        override val tag = "route-trash"
    }

    /** The Archive or the Trash: a page of lists to restore. */
    sealed interface Bin : Top {
        override val coreKey: String
    }

    data object Settings : Top {
        override val coreKey = """{"screen":"settings"}"""
        override val tag = "route-settings"
    }

    /**
     * A section of Settings, opened from its list on top of it: [id] is the web's section id
     * (section-ids.ts, `/settings/<id>`), so a link names the same page. The core's Settings screen
     * draws it, as it draws the list.
     */
    data class SettingsPage(val id: String) : Route {
        override val coreKey get() = Settings.coreKey
        override val tag get() = "route-settings-$id"
    }

    /** Settings › About › Open-source licenses (its own page, as the web's). */
    data object Licenses : Route {
        override val tag = "route-licenses"
    }

    /** Settings › Calendars: the subscribed calendars (opened over Settings; back closes it). */
    data object Calendars : Route {
        override val coreKey = """{"screen":"calendars"}"""
        override val tag = "route-calendars"
    }

    /** A list (a space); opened from Browse, it starts a new stack like the nav bar's places. */
    data class List(val id: String) : Top {
        override val coreKey get() = """{"screen":"list","id":"$id"}"""
        override val tag = "route-list"
    }

    /**
     * A tag's view (the web's `tag:<name>`): the open tasks with tag [name] or one inside it, from
     * every list. Opened over the current place (from Search); back closes it.
     */
    data class Tag(val name: String) : Route {
        // Built as JSON, so a name with quotes or backslashes stays one string.
        override val coreKey: String get() = JSONObject().put("screen", "view").put("view", JSONObject().put("kind", "tag").put("tag", name)).toString()
        override val tag = "route-tag"

        /** The core's key for the view shown as [look] (the look omitted while empty). */
        fun keyOf(look: ListLook): String = lookKey(JSONObject(coreKey), look)
    }

    /**
     * An area's page: its lists' open tasks, a part per list. Opened from Browse, it starts a new
     * stack; a list opened from it goes on top ([Nav.push]), so back returns to the area.
     */
    data class Area(val id: String) : Top {
        override val coreKey get() = """{"screen":"area","id":"$id"}"""
        override val tag = TAG

        companion object {
            const val TAG = "route-area"
        }
    }

    /**
     * A view that collects tasks from every list (the core's `ViewKind`): Anytime or Someday,
     * opened from Browse as a place of its own.
     */
    data class View(val kind: ViewKind) : Top {
        override val coreKey get() = """{"screen":"view","view":{"kind":"${kind.key}"}}"""
        override val tag get() = "route-${kind.key}"

        /** The core's key for the view shown as [look] (the look omitted while empty). */
        fun keyOf(look: ListLook): String = lookKey(JSONObject().put("screen", "view").put("view", JSONObject().put("kind", kind.key)), look)
    }

    /**
     * A saved filter's view (the web's `filter:<id>`): the tasks its rules pick from every list,
     * opened from Browse as a place of its own.
     */
    data class Filter(val id: String) : Top {
        override val coreKey: String get() = JSONObject().put("screen", "view").put("view", JSONObject().put("kind", "filter").put("id", id)).toString()
        override val tag = "route-filter"
    }

    /** The views [View] opens, by the core's `kind`. */
    enum class ViewKind(val key: String) { Anytime("anytime"), Someday("someday"), Assigned("assigned") }

    /** A task's card, full screen (the notes editor's home). */
    data class Card(val taskId: String) : Route {
        override val coreKey get() = """{"screen":"task","id":"$taskId"}"""
        override val tag = "route-card"
    }

    /**
     * The nav bar's places and Settings: opening one starts a new stack. A type rather than a list
     * of the objects, which a companion would build while they're still initialising (nulls).
     */
    sealed interface Top : Route
}

/**
 * The back stack. Opening a top-level route replaces the stack; any other goes on top; back pops
 * it. A plain stack, held by the app's view model, so a rotation keeps it.
 */
class Nav(start: Route = Route.Inbox) {
    private val _stack = MutableStateFlow(listOf(start))
    val stack: StateFlow<List<Route>> = _stack.asStateFlow()

    val current: Route get() = _stack.value.last()

    fun go(route: Route) {
        _stack.update { s ->
            when {
                route is Route.Top -> listOf(route)
                s.last() == route -> s
                else -> s + route
            }
        }
    }

    /** Puts [route] on top, a top-level one too (a list opened from an area's page: back returns to it). */
    fun push(route: Route) {
        _stack.update { s -> if (s.last() == route) s else s + route }
    }

    /**
     * A link's [routes] (views.url-links): on top of where the user is, so back returns there; with
     * [fresh] (the app was opened with the link) in place of the stack, so back leaves the app.
     */
    fun open(routes: List<Route>, fresh: Boolean) {
        if (routes.isEmpty()) return
        _stack.update { s -> if (fresh) routes else if (s.takeLast(routes.size) == routes) s else s + routes }
    }

    /** Pops the top; false when there's nothing under it (the system's back leaves the app then). */
    fun back(): Boolean {
        if (_stack.value.size <= 1) return false
        _stack.update { it.dropLast(1) }
        return true
    }
}
