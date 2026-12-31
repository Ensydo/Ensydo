package com.ensydo.nativeapp.nav

/**
 * The view shown last, which a cold start opens again (the web's `ensydo:view`, navigation.svelte.ts
 * `keepView`/`readView`), kept on this device in the web's words: a list's id, a view's name
 * (`today`, `upcoming`, `habits`, `calendar`, …), `filter:<id>`, or empty for the Inbox. A tag's
 * view is never kept (its name would sit unsealed, tb3cyt05): the view under its page is. An area
 * is `area:<id>`, as the web has no word of its own for one (its areas are lists).
 */
// @feature:views.reopen-last
object LastView {
    private const val FILTER = "filter:"
    private const val AREA = "area:"

    /** The views by the web's name for them. */
    private val NAMED by lazy {
        mapOf(
            "today" to Route.Today,
            "upcoming" to Route.Upcoming,
            "anytime" to Route.View(Route.ViewKind.Anytime),
            "someday" to Route.View(Route.ViewKind.Someday),
            "assigned" to Route.View(Route.ViewKind.Assigned),
            "notes" to Route.View(Route.ViewKind.Notes),
            "habits" to Route.Routines,
            "calendar" to Route.Calendar,
            "reminders" to Route.Reminders,
            "updates" to Route.Updates,
            "activity" to Route.Activity,
            "completed" to Route.Completed,
            // History's Won't do is a tab of the Completed page here.
            "wontdo" to Route.Completed,
            "week" to Route.Week,
            "drafts" to Route.Drafts,
            "archive" to Route.Archive,
            "trash" to Route.Trash,
        )
    }

    /** What [shown] (the view on screen, `stack.shown()`) is kept as; null for a page that isn't a view (Settings), which leaves the last one. */
    fun code(shown: Route): String? = when (shown) {
        Route.Inbox -> ""
        is Route.List -> shown.id
        is Route.Area -> AREA + shown.id
        is Route.Filter -> FILTER + shown.id
        is Route.Top -> NAMED.entries.firstOrNull { it.value == shown }?.key
        else -> null
    }

    /**
     * The view [code] names, for a start with nothing else to open; null for the Inbox, a tag's,
     * Get started's or a word this version doesn't know (the Inbox, as the web falls back). A list
     * that's gone leaves its page for the Inbox once the core says so.
     */
    fun route(code: String?, inboxId: String?): Route.Top? {
        if (code.isNullOrEmpty() || code.startsWith("tag:")) return null
        NAMED[code]?.let { return it }
        if (code.startsWith(FILTER)) return code.removePrefix(FILTER).ifEmpty { null }?.let(Route::Filter)
        if (code.startsWith(AREA)) return code.removePrefix(AREA).ifEmpty { null }?.let(Route::Area)
        // Another word of the web's (`start`, a view this app has no page for) isn't a list's id.
        if (code.contains(':') || code == "start") return null
        return listRoute(code, inboxId).takeIf { it != Route.Inbox }
    }
}
