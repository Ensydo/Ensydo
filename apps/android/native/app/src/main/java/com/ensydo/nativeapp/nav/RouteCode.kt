package com.ensydo.nativeapp.nav

/**
 * The back stack as the app's saved state keeps it while Android has ended the process: a word per
 * route (its kind, then `:` and its argument).
 */
object RouteCode {
    /** The routes without an argument, by their tag. */
    private val PLAIN by lazy {
        listOf(
            Route.Inbox, Route.Today, Route.Upcoming, Route.Routines, Route.Calendar, Route.Reminders, Route.Updates,
            Route.Archive, Route.Trash, Route.Completed, Route.Week, Route.Drafts, Route.Activity, Route.Settings, Route.Licenses, Route.Calendars,
            Route.Groups,
        ).associateBy { it.tag }
    }

    fun of(route: Route): String = when (route) {
        is Route.SettingsPage -> "settings:${route.id}"
        is Route.List -> "list:${route.id}"
        is Route.Area -> "area:${route.id}"
        is Route.Tag -> "tag:${route.name}"
        is Route.View -> "view:${route.kind.key}"
        is Route.Filter -> "filter:${route.id}"
        is Route.Card -> "card:${route.taskId}"
        is Route.Group -> "group:${route.id}"
        else -> route.tag
    }

    /** The route [code] names; null for one this version doesn't know. */
    fun route(code: String): Route? {
        val arg = code.substringAfter(':', "").ifEmpty { return PLAIN[code] }
        return when (code.substringBefore(':')) {
            "settings" -> Route.SettingsPage(arg)
            "list" -> Route.List(arg)
            "area" -> Route.Area(arg)
            "tag" -> Route.Tag(arg)
            "view" -> Route.ViewKind.entries.firstOrNull { it.key == arg }?.let(Route::View)
            "filter" -> Route.Filter(arg)
            "card" -> Route.Card(arg)
            "group" -> Route.Group(arg)
            else -> null
        }
    }

    /** The stack of [codes]; the Inbox alone without any it knows. */
    fun stack(codes: List<String>?): List<Route> = codes.orEmpty().mapNotNull(::route).ifEmpty { listOf(Route.Inbox) }
}
