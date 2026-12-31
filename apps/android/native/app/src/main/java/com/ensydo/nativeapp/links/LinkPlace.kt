package com.ensydo.nativeapp.links

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import org.json.JSONObject

/**
 * Where a link leads, as the core read it (its `link` reader, crates/ensydo-core/src/screens/link.rs
 * `LinkPlace`, the web's routes.ts `parsePath`): a view by kind ([view]: `inbox`, `list`, `today`,
 * `habits`, `tag`, `filter`, `settings`, …), its list's, filter's or routine's [id], its [tag] or Settings'
 * [section], and the task open in it ([task], with its [row] for the card). Nothing set: not a link
 * to a view or task.
 */
@Immutable
data class LinkPlace(
    val view: String? = null,
    val id: String? = null,
    val tag: String? = null,
    val section: String? = null,
    val task: String? = null,
    /** The code of the task's comment the link points to (`#c-<code>`): the card shows it, lit. */
    val comment: String? = null,
    val row: TaskRow? = null,
    /** A task or list this device doesn't have (the web's `link_no_access`). */
    val unknown: Boolean = false,
    /** The core hasn't read the records yet: ask again. */
    val loading: Boolean = false,
) {
    /**
     * The routes it opens, in the order they go on the stack (Settings' section over Settings);
     * empty for a view the app has no page for (Assigned, History's other tabs): a
     * task in one opens over what's shown.
     */
    fun routes(): List<Route> = when (view) {
        "inbox" -> listOf(Route.Inbox)
        "list" -> listOfNotNull(id?.let(Route::List))
        "today" -> listOf(Route.Today)
        "upcoming" -> listOf(Route.Upcoming)
        "anytime" -> listOf(Route.View(Route.ViewKind.Anytime))
        "someday" -> listOf(Route.View(Route.ViewKind.Someday))
        // @feature:notes.view
        "notes" -> listOf(Route.View(Route.ViewKind.Notes))
        "habits" -> listOf(Route.Routines)
        "calendar" -> listOf(Route.Calendar)
        "reminders" -> listOf(Route.Reminders)
        "updates" -> listOf(Route.Updates)
        "archive" -> listOf(Route.Archive)
        "trash" -> listOf(Route.Trash)
        "completed" -> listOf(Route.Completed)
        // @feature:history.week
        "week" -> listOf(Route.Week)
        "drafts" -> listOf(Route.Drafts)
        // @feature:history.activity
        "activity" -> listOf(Route.Activity)
        "tag" -> listOfNotNull(tag?.let(Route::Tag))
        "filter" -> listOfNotNull(id?.let(Route::Filter))
        "settings" -> when {
            section.isNullOrEmpty() -> listOf(Route.Settings)
            // Calendars is a page of its own, as Settings' row opens it (SettingsRoutes).
            section == "calendars" -> listOf(Route.Settings, Route.Calendars)
            // @feature:groups.manage
            section == "groups" -> listOf(Route.Settings, Route.Groups)
            else -> listOf(Route.Settings, Route.SettingsPage(section))
        }
        else -> emptyList()
    }

    companion object {
        /** The core's answer (camelCase JSON). Call it off the main thread. */
        fun parse(o: JSONObject) = LinkPlace(
            view = o.str("view"),
            id = o.str("id"),
            tag = o.str("tag"),
            section = o.str("section"),
            task = o.str("task"),
            comment = o.str("comment"),
            row = o.optJSONObject("row")?.let { TaskRow.parse(it) },
            unknown = o.optBoolean("unknown"),
            loading = o.optBoolean("loading"),
        )

        private fun JSONObject.str(key: String) = if (has(key) && !isNull(key)) getString(key) else null
    }
}

/** A list's or task's link to share (the core's `shareLink` reader, the web's `shareUrl`). */
@Immutable
data class ShareLink(val url: String) {
    companion object {
        /** The core's answer. */
        fun parse(o: JSONObject) = ShareLink(o.getString("url"))
    }
}
