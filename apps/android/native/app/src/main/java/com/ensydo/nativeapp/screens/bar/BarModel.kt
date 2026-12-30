package com.ensydo.nativeapp.screens.bar

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a place opens (the core's `ChoiceKind`, crates/ensydo-core/src/screens/bar.rs). [Section]
 * is the app's own, never the core's: a list's section in Browse's strip ([BarChoice.value] its
 * part's key, [BarChoice.name] null for Completed).
 */
enum class ChoiceKind { Inbox, View, Tool, Search, Filter, List, Area, Section }

/**
 * A place: what a bar button, a recent place or a favourite opens (the core's `Choice`). [name] is a list's,
 * area's or filter's; the app words the others. [icon]: a list's, the Inbox's, a filter's, an
 * area's own; null for the others.
 */
@Immutable
data class BarChoice(
    val value: String,
    val kind: ChoiceKind,
    val name: String? = null,
    val icon: ListGlyph? = null,
    val color: String? = null,
)

/** A heading in the picker: an area that isn't a place of its own; [name] null for Personal and Shared with you ([shared]). */
@Immutable
data class BarHeading(val name: String?, val shared: Boolean)

/** A row of the picker, in the core's order: a [choice] or a [heading], its [group] (a gap between groups), [depth] (1: a list under its area) and whether it can be one of Browse's favourites ([favourite]). */
@Immutable
data class BarRow(val choice: BarChoice?, val heading: BarHeading?, val group: String, val depth: Int, val favourite: Boolean = false)

/**
 * From the core's `bar` screen: every place there is to pick ([choices]), the places opened last
 * ([recent], an empty search's) and Browse's favourite places ([favourites]).
 */
@Immutable
data class BarModel(
    val choices: List<BarRow> = emptyList(),
    val recent: List<BarChoice> = emptyList(),
    val favourites: List<BarChoice> = emptyList(),
) {
    companion object {
        /**
         * The optional kinds this app opens. Later steps add `updates`, `history`,
         * `assigned` and `notes` as the app gets their screens.
         */
        val OPENS = listOf("habits", "calendar", "filter")

        /**
         * The core's screen key for the places opened last on this device ([recent], newest first), the one shown ([current]) and the stored [favourites]. Off the main thread.
         */
        fun key(recent: List<String> = emptyList(), current: String? = null, favourites: List<String> = emptyList()): String = JSONObject()
            .put("screen", "bar")
            .put("opens", JSONArray(OPENS))
            .apply { if (recent.isNotEmpty()) put("recent", JSONArray(recent)) }
            .apply { if (current != null) put("current", current) }
            .apply { if (favourites.isNotEmpty()) put("favourites", JSONArray(favourites)) }
            .toString()

        /** The web's `RECENT_LISTS` + 1: how many recent places this device keeps (the one shown is left out). */
        const val RECENT_KEPT = 4

        /** The web's `rememberList`: [recent] with [id] opened now, newest first. */
        fun remember(recent: List<String>, id: String): List<String> =
            if (recent.firstOrNull() == id) recent else (listOf(id) + recent.filter { it != id }).take(RECENT_KEPT)

        /** How many favourites Browse shows (the core's `FAVOURITES`). */
        const val FAVOURITES = 5

        /**
         * The stored favourites with [value] where [was] is (null: at the end); the two swap when
         * [value] is one already. A null [value] takes [was] out. By value, so one that shows
         * nothing now (its list is archived: [hidden]) keeps its place and isn't one of the
         * [FAVOURITES] that fit: with those, one more changes nothing.
         */
        fun withFavourite(stored: List<String>, was: String?, value: String?, hidden: Set<String> = emptySet()): List<String> = when {
            was == value -> stored
            value == null -> stored - was!!
            was == null -> if (value in stored || (stored - hidden).size >= FAVOURITES) stored else stored + value
            else -> stored.map { if (it == was) value else if (it == value) was else it }
        }

        /** The core's bar model as values, in its order. Off the main thread. */
        fun parse(json: JSONObject): BarModel {
            val choices = json.getJSONArray("choices").objects().map { r ->
                BarRow(
                    choice = r.optJSONObject("choice")?.let(::choice),
                    heading = r.optJSONObject("heading")?.let { h -> BarHeading(h.text("name"), h.optBoolean("shared")) },
                    group = r.getString("group"),
                    depth = r.optInt("depth"),
                    favourite = r.optBoolean("favourite"),
                )
            }
            val recent = json.optJSONArray("recent")?.objects()?.map(::choice).orEmpty()
            val favourites = json.optJSONArray("favourites")?.objects()?.map(::choice).orEmpty()
            return BarModel(choices, recent, favourites)
        }

        private fun choice(c: JSONObject) = BarChoice(
            value = c.getString("value"),
            kind = when (c.getString("kind")) {
                "inbox" -> ChoiceKind.Inbox
                "view" -> ChoiceKind.View
                "tool" -> ChoiceKind.Tool
                "search" -> ChoiceKind.Search
                "filter" -> ChoiceKind.Filter
                "list" -> ChoiceKind.List
                "area" -> ChoiceKind.Area
                else -> throw org.json.JSONException("a place's kind")
            },
            name = c.text("name"),
            icon = c.optJSONObject("icon")?.let(::listGlyph),
            color = c.text("color"),
        )

        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).takeIf { has(key) }

        private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
    }
}
