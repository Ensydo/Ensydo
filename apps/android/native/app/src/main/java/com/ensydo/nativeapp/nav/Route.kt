package com.ensydo.nativeapp.nav

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.smart.lookKey
import org.json.JSONObject

/** The page of list [id]: the Inbox's own when it's the Inbox's list ([inboxId]). */
fun listRoute(id: String, inboxId: String?): Route.Top = if (id == inboxId) Route.Inbox else Route.List(id)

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

    /**
     * Updates › For you (opened from Browse's bell, as the web's Updates tool): missed reminders and
     * what others did in shared lists. Its core key carries when it opened (screens/updates `updatesKey`); Reminders is its
     * other tab.
     */
    data object Updates : Top {
        override val tag = "route-updates"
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

    /** History's Completed and Won't do (opened from Browse, as the web's History tabs). */
    data object Completed : History {
        override val coreKey = """{"screen":"completed"}"""
        override val tag = "route-completed"
    }

    /** Your week: what got done in the last seven days and what has waited too long (the core's `week`). */
    data object Week : History {
        override val coreKey = """{"screen":"week"}"""
        override val tag = "route-week"
    }

    /** History's Drafts: what this device kept of tasks gone elsewhere (the core's `drafts`). */
    data object Drafts : History {
        override val coreKey = """{"screen":"drafts"}"""
        override val tag = "route-drafts"
    }

    /**
     * Activity (the web's `activity`, Updates' third tab): what happened in the user's lists,
     * filtered. Its core key carries the filters (screens/history `activityKey`).
     */
    data object Activity : Top {
        override val tag = "route-activity"
    }

    /** A page of History (the web's History tool's tabs), opened from Browse's rows. */
    sealed interface History : Top

    /** The Archive or the Trash: a page of lists to restore. */
    sealed interface Bin : History {
        override val coreKey: String
    }

    data object Settings : Top {
        override val coreKey = """{"screen":"settings"}"""
        override val tag = "route-settings"
    }

    /**
     * A section of Settings, opened from its list on top of it: [id] is the web's section id
     * (section-ids.ts, `/settings/<id>`), so a link names the same page. The core's Settings screen
     * draws it, as it draws the list. [setting]: the item a search result opens it scrolled to
     * (SettingsFocus.kt), not part of its link.
     */
    data class SettingsPage(val id: String, val setting: String? = null) : Route {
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

    /** Settings › Groups: the user's groups (opened over Settings; back closes it). */
    data object Groups : Route {
        override val coreKey = """{"screen":"groups"}"""
        override val tag = "route-groups"
    }

    /** A group's page, opened from Settings › Groups: the same core screen, its group [id]. */
    data class Group(val id: String) : Route {
        override val coreKey get() = Groups.coreKey
        override val tag get() = "route-group"
    }

    /** A list (a space); opened from Browse, search or an area's page it goes on top, so back returns to that view. */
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
     * An area's page: its lists' open tasks, a part per list. A list opened from it goes on top,
     * so back returns to the area.
     */
    data class Area(val id: String) : Top {
        override val coreKey get() = """{"screen":"area","id":"$id"}"""
        override val tag = TAG

        companion object {
            const val TAG = "route-area"
        }
    }

    /**
     * A view that collects tasks from every list (the core's `ViewKind`): Anytime or Someday, or
     * every note (Notes), opened from Browse as a place of its own.
     */
    data class View(val kind: ViewKind) : Top {
        override val coreKey get() = if (kind == ViewKind.Notes) """{"screen":"notes"}""" else """{"screen":"view","view":{"kind":"${kind.key}"}}"""
        override val tag get() = "route-${kind.key}"

        /** The core's key for the view shown as [look] (the look omitted while empty); Notes is a screen of its own (`ScreenKey::Notes`). */
        fun keyOf(look: ListLook): String = lookKey(
            if (kind == ViewKind.Notes) JSONObject().put("screen", "notes") else JSONObject().put("screen", "view").put("view", JSONObject().put("kind", kind.key)),
            look,
        )
    }

    /**
     * A saved filter's view (the web's `filter:<id>`): the tasks its rules pick from every list,
     * opened from Browse as a place of its own.
     */
    data class Filter(val id: String) : Top {
        override val coreKey: String get() = JSONObject().put("screen", "view").put("view", JSONObject().put("kind", "filter").put("id", id)).toString()
        override val tag = "route-filter"
    }

    /** The views [View] opens, by the core's `kind` (Notes: the core's Notes screen, the web's `notes` view), in Browse's order. */
    enum class ViewKind(val key: String) { Notes("notes"), Anytime("anytime"), Someday("someday"), Assigned("assigned") }

    /** A task's card, full screen (the notes editor's home). */
    data class Card(val taskId: String) : Route {
        override val coreKey get() = """{"screen":"task","id":"$taskId"}"""
        override val tag = "route-card"
    }

    /**
     * A view of its own (a place of the nav bar, a list, a tool, Settings), which the bar lights;
     * the others belong to the one below them ([shown]). A type rather than a list of the objects,
     * which a companion would build while they're still initialising (nulls).
     */
    sealed interface Top : Route
}
