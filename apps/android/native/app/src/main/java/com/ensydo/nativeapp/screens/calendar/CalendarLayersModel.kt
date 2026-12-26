package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/** Keys to show and keys to hide: what a tap writes, as the core worked it out (`Changes`). */
@Immutable
data class LayerChanges(val show: List<String>, val hide: List<String>) {
    /** Sent back as the core gave it. */
    fun toJson(): JSONObject = JSONObject().put("show", JSONArray(show)).put("hide", JSONArray(hide))
}

/** A row's mark (crates/ensydo-core/src/screens/calendar_layers.rs `Mark`). */
sealed interface LayerMark {
    /** A list (the [inbox] among them): its icon and colour, as in Browse. */
    data class List(val glyph: ListGlyph, val color: String?, val inbox: Boolean) : LayerMark

    /**
     * An area's heading: its eye is all its lists'. Its [glyph] and [color] as Tasks heads it (on
     * an area's square; [legacy], a list heading a group: as a list's); an area with no icon
     * ("Personal" among them) has the plain list glyph, "Shared with you" (no area) none.
     */
    data class Area(val shared: Boolean, val glyph: ListGlyph? = null, val color: String? = null, val legacy: Boolean = false) : LayerMark

    data object Deadlines : LayerMark

    /** A routine: its icon as the core gives it (`lucide:<name>` or `emoji:…`, for `RoutineIcon`) and colour. */
    data class Routine(val icon: String, val color: String?) : LayerMark

    /** A subscribed calendar: its colour. */
    data class Calendar(val color: String?) : LayerMark
}

/** One row: [name] null when the shell words it (the Inbox, Deadlines, an area without one). */
@Immutable
data class LayerRow(
    val key: String,
    val name: String?,
    val mark: LayerMark,
    val shown: Boolean,
    val nested: Boolean,
    val toggle: LayerChanges,
    /** "Show only this"; null for an area's heading. */
    val only: LayerChanges?,
)

/** A group: `lists` (with deadlines), `habits` (routines) or `calendars`. */
@Immutable
data class LayerGroup(
    val id: String,
    /** It has a heading (its title): the core decides (routines and calendars, not the lists). */
    val heading: Boolean,
    val rows: List<LayerRow>,
    /** Every key of it is hidden: its eye is crossed out (Show all), else open (Hide all). */
    val allHidden: Boolean,
    /** What its heading's eye changes; null: no eye. */
    val eye: LayerChanges?,
    val showAll: LayerChanges,
    val hideAll: LayerChanges,
)

/**
 * How the shown calendars' fetching goes (the core's `Feeds`): being fetched, or how long ago
 * ([updatedAgo]; null: under a minute) and the names of those that [failed].
 */
@Immutable
data class CalendarFeeds(val refreshing: Boolean, val updatedAgo: Ago?, val failed: List<String>)

/** What the calendar shows, by group: the core's `calendarLayers` screen. */
@Immutable
data class CalendarLayersModel(
    val groups: List<LayerGroup>,
    /** How many are hidden over all groups. */
    val hidden: Int,
    val showEverything: LayerChanges,
    val hideEverything: LayerChanges,
    /** Whether done tasks show (the view menu's Show completed). */
    val completed: Boolean = true,
    /** Whether events the user declined show (Show declined). */
    val declined: Boolean = true,
    /** Said under the calendars; null: nothing to say. */
    val feeds: CalendarFeeds? = null,
) {
    companion object {
        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)

        private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

        private fun JSONArray.strings() = (0 until length()).map { getString(it) }

        private fun changes(json: JSONObject) = LayerChanges(json.getJSONArray("show").strings(), json.getJSONArray("hide").strings())

        private fun mark(m: JSONObject): LayerMark = when (val kind = m.getString("kind")) {
            "list" -> LayerMark.List(listGlyph(m.getJSONObject("icon")), m.text("color"), m.getBoolean("inbox"))
            "area" -> LayerMark.Area(
                m.getBoolean("shared"),
                m.optJSONObject("icon")?.let(::listGlyph),
                m.text("color"),
                m.optBoolean("legacy"),
            )
            "deadlines" -> LayerMark.Deadlines
            "habit" -> LayerMark.Routine(m.getString("icon"), m.text("color"))
            "calendar" -> LayerMark.Calendar(m.text("color"))
            // A mark this app doesn't know (a newer core's) fails the parse, as a missing field does.
            else -> throw org.json.JSONException("unknown layer mark $kind")
        }

        private fun row(r: JSONObject) = LayerRow(
            key = r.getString("key"),
            name = r.text("name"),
            mark = mark(r.getJSONObject("mark")),
            shown = r.getBoolean("shown"),
            nested = r.getBoolean("nested"),
            toggle = changes(r.getJSONObject("toggle")),
            only = if (r.isNull("only")) null else changes(r.getJSONObject("only")),
        )

        fun parse(json: JSONObject) = CalendarLayersModel(
            groups = json.getJSONArray("groups").objects().map { g ->
                LayerGroup(
                    id = g.getString("id"),
                    heading = g.getBoolean("heading"),
                    rows = g.getJSONArray("rows").objects().map(::row),
                    allHidden = g.getBoolean("allHidden"),
                    eye = if (g.isNull("eye")) null else changes(g.getJSONObject("eye")),
                    showAll = changes(g.getJSONObject("showAll")),
                    hideAll = changes(g.getJSONObject("hideAll")),
                )
            },
            hidden = json.getInt("hidden"),
            showEverything = changes(json.getJSONObject("showEverything")),
            hideEverything = changes(json.getJSONObject("hideEverything")),
            completed = json.getBoolean("completed"),
            declined = json.getBoolean("declined"),
            feeds = json.optJSONObject("feeds")?.let { f ->
                CalendarFeeds(f.getBoolean("refreshing"), f.optJSONObject("updatedAgo")?.let(Ago::parse), f.getJSONArray("failed").strings())
            },
        )
    }
}
