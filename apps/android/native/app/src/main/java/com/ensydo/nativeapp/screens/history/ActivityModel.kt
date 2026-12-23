package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.screens.updates.FeedCard
import com.ensydo.nativeapp.screens.updates.FeedParse
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/** What happened, to filter by (the core's activity.rs `Kind`, the web's `FILTER_KINDS`); [wire] is its name in the core's JSON. */
enum class ActivityKind(val wire: String) {
    Created("created"),
    Completed("completed"),
    Edited("edited"),
    Assigned("assigned"),
    Moved("moved"),
    Deleted("deleted"),
    Comment("comment"),
    ;

    companion object {
        fun of(wire: String): ActivityKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** A person to filter by: [person] "You" when it's the user, "Someone" without a name. */
@Immutable
data class PersonChoice(val person: CardAssignee, val chosen: Boolean)

/** What a list choice is (the core's `ListIs`), for its words. */
enum class ListIs { Inbox, List, Area, Personal, SharedWithYou }

/** A list, or an area (`area:<key>`: all its lists), to filter by, in the sidebar's order; [depth] 1 under its area. */
@Immutable
data class ListChoice(val id: String, val `is`: ListIs, val name: String, val depth: Int, val mark: HitMark?, val chosen: Boolean)

/** A kind to filter by. */
@Immutable
data class KindChoice(val kind: ActivityKind, val chosen: Boolean)

/** Activity (the core's `activity` screen, screens/activity.rs), in its order. */
@Immutable
data class ActivityModel(
    /** Something happened: the search field and the chips show. */
    val any: Boolean,
    /** Empty with fewer than two: no chip. */
    val people: List<PersonChoice>,
    /** Empty with fewer than two: no chip. */
    val lists: List<ListChoice>,
    val kinds: List<KindChoice>,
    /** A filter is on: Clear filters. */
    val filtering: Boolean,
    /** What matches, newest first. */
    val cards: List<FeedCard>,
    /** More than shown: "Show more". */
    val more: Boolean,
    /** Nothing shows: why (`nothing`, `filtered`); null: something does. */
    val empty: String?,
    /** One task's own history: how many events it has, shown or not; null for every other key. */
    val total: Int? = null,
) {
    companion object {
        /** Parses the core's model; off the main thread ([ActivityViewModel]). */
        fun parse(json: JSONObject): ActivityModel = ActivityModel(
            any = json.optBoolean("any"),
            people = json.optJSONArray("people").objects().map { p ->
                PersonChoice(CardAssignee.parse(p), p.optBoolean("chosen"))
            },
            lists = json.optJSONArray("lists").objects().map { l ->
                ListChoice(
                    id = l.getString("id"),
                    `is` = when (l.optString("is")) {
                        "inbox" -> ListIs.Inbox
                        "area" -> ListIs.Area
                        "personal" -> ListIs.Personal
                        "sharedWithYou" -> ListIs.SharedWithYou
                        else -> ListIs.List
                    },
                    name = l.optString("name"),
                    depth = l.optInt("depth"),
                    mark = l.optJSONObject("mark")?.let { m ->
                        m.optJSONObject("icon")?.let { HitMark(listGlyph(it), if (m.isNull("color")) null else m.optString("color").ifEmpty { null }, m.optBoolean("inbox")) }
                    },
                    chosen = l.optBoolean("chosen"),
                )
            },
            kinds = json.optJSONArray("kinds").objects().mapNotNull { k ->
                ActivityKind.of(k.optString("kind"))?.let { KindChoice(it, k.optBoolean("chosen")) }
            },
            filtering = json.optBoolean("filtering"),
            cards = FeedParse.cards(json.optJSONArray("cards")),
            more = json.optBoolean("more"),
            empty = if (json.has("empty") && !json.isNull("empty")) json.getString("empty") else null,
            total = if (json.has("total") && !json.isNull("total")) json.getInt("total") else null,
        )

        private fun JSONArray?.objects(): List<JSONObject> =
            this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()
    }
}

/** The filters as chosen on this page (the core's `Filters`, carried by the key): none of a kind lets all through. */
@Immutable
data class ActivityFilters(
    val people: Set<String> = emptySet(),
    val lists: Set<String> = emptySet(),
    val kinds: Set<ActivityKind> = emptySet(),
    val query: String = "",
)

/** Activity's key (`ScreenKey::Activity`): the [filters], and [limit] past the first 60 shows more. */
internal fun activityKey(filters: ActivityFilters, limit: Int): String {
    val key = JSONObject().put("screen", "activity")
    if (filters.people.isNotEmpty()) key.put("people", JSONArray(filters.people.toList()))
    if (filters.lists.isNotEmpty()) key.put("lists", JSONArray(filters.lists.toList()))
    if (filters.kinds.isNotEmpty()) key.put("kinds", JSONArray(filters.kinds.map { it.wire }))
    if (filters.query.isNotEmpty()) key.put("query", filters.query)
    if (limit > 0) key.put("limit", limit)
    return key.toString()
}
