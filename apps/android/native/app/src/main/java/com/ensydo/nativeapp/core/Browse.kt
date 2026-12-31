package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * A list in Browse: the Inbox or an area's list, with its open count, its icon and its colour as
 * stored (crates/ensydo-core/src/screens/browse.rs).
 */
@Immutable
data class BrowsePlace(
    val id: String,
    val name: String,
    val late: Int,
    val today: Int,
    /** Its icon as the core picked it (`ListIcon`), ready to draw. */
    val icon: ListGlyph? = null,
    val color: String? = null,
    /** Its icon as stored, for Edit list to start from; null for the default. */
    val iconStored: String? = null,
    /** Its sections in order, for Move to's second step. */
    val sections: List<BrowseSection> = emptyList(),
    /** Where Arrange may drag it from its area (the core's `reach`, area-drag's `mayGo`). */
    val reach: Reach = Reach.Own,
    /**
     * What a drop into each area asks first, by the area's id (null: no area), as the core says
     * (its `asks`, AreaMoveDialog: [ShareAsk.Share] or [ShareAsk.Unshare]); an area not here just moves.
     */
    val asks: Map<String?, ShareAsk> = emptyMap(),
    /** Its tasks show its colour in mixed views (the core's `marked`), for Edit list's switch. */
    val marked: Boolean = false,
    /** The user may only look at it (the core's `lookOnly`): Move to leaves it out, and + on its page adds to the Inbox. */
    val lookOnly: Boolean = false,
)

/** What a list's move into or out of a shared area asks first (the core's `AreaAsk`). */
@Immutable
sealed interface ShareAsk {
    /** Into an area shared with others: "Share … ?". */
    data object Share : ShareAsk

    /** Out of the shared area [area] (its name) that shares it: "Stop sharing … ?". */
    data class Unshare(val area: String) : ShareAsk

    companion object {
        /** The core's `ask` object, null for none. */
        fun of(json: JSONObject?): ShareAsk? = when (json?.optString("kind")) {
            "share" -> Share
            "unshare" -> Unshare(json.optString("area"))
            else -> null
        }
    }
}

/** Where a list may be dragged to from its area; always among its own area's lists. */
enum class Reach {
    /** The user's own: into any area but "Shared with you". */
    Own,

    /** Someone else's, not shared through its area: into any area. */
    Others,

    /** Someone else's shared through its area: it stays there. */
    Stays,
    ;

    /**
     * It may go from area [from] into area [to] (a drop that changes who sees it asks first), but
     * not someone else's into the unmade "Personal" (the core would put it back in Shared with you).
     */
    fun mayGo(from: BrowseArea, to: BrowseArea): Boolean = from === to || when (this) {
        Own -> !to.shared
        Others -> to.id != null || to.shared
        Stays -> false
    }
}

/** How far each list is, in percent by its id (the core's `ListProgress`), for the pies in Browse. */
@Immutable
data class ListProgress(val lists: Map<String, Int>) {
    companion object {
        const val KEY = """{"screen":"listProgress"}"""

        fun parse(json: JSONObject): ListProgress {
            val lists = json.getJSONObject("lists")
            return ListProgress(lists.keys().asSequence().associateWith(lists::getInt))
        }
    }
}

/** A list's section, as Move to offers it. */
@Immutable
data class BrowseSection(val id: String, val name: String)

/**
 * An area and its lists; [name] null for "Shared with you" ([shared]) and the unnamed personal one.
 * [iconStored] and [color] as stored, for Edit area; [inside]: the names of the lists inside it,
 * deep, which its Archive and Delete ask about first (none: no question); [mine]: the user owns it
 * (Archive and Delete are theirs); [movable]: its place among the areas they can move.
 */
@Immutable
data class BrowseArea(
    val id: String?,
    val name: String?,
    val shared: Boolean,
    val lists: List<BrowsePlace>,
    val iconStored: String? = null,
    val color: String? = null,
    val inside: List<String> = emptyList(),
    val mine: Boolean = false,
    val movable: Movable? = null,
    /** Its icon for its heading (the core's, its own or the default); null for "Shared with you" and "Personal". */
    val icon: ListGlyph? = null,
    /** A plain list heading the group (nesting from before areas): its icon drawn as a list's, not on a square. */
    val legacy: Boolean = false,
)

/** An area's place among the user's own areas (the core's `moveArea` `to` is [at] ± 1). */
@Immutable
data class Movable(val at: Int, val last: Boolean) {
    val first: Boolean get() = at == 0
}

/** A smart view Browse shows (the core's `Smart`: `today`, `upcoming`, `assigned`) with its counts. */
@Immutable
data class BrowseSmart(val view: String, val late: Int, val today: Int)

/** A saved filter Browse shows (the core's `FilterEntry`). */
@Immutable
data class BrowseFilter(val id: String, val name: String, val icon: ListGlyph? = null)

/** A template New list offers (the core's `TemplateEntry`): its icon as stored and its list's colour. */
@Immutable
data class BrowseTemplate(val id: String, val name: String, val icon: String?, val color: String?)

/** The core's Browse model, as the app draws it: the Inbox, the smart views and the areas' lists. */
@Immutable
data class BrowseModel(
    val inbox: BrowsePlace?,
    val areas: List<BrowseArea>,
    val headings: Boolean,
    /** A new list's colour, as the core picked it (`freshColor`). */
    val freshColor: String? = null,
    /** The smart views, in the core's order (Anytime and Someday are the shell's to add). */
    val smart: List<BrowseSmart> = emptyList(),
    /** The saved filters, in order. */
    val filters: List<BrowseFilter> = emptyList(),
    /** The templates a new list can be made from, in order. */
    val templates: List<BrowseTemplate> = emptyList(),
    /** The user's own circle as their profile has it (the core's `me`): the account button's; null before the profile is here. */
    val me: CardAssignee? = null,
) {
    /** A list by its id (the Inbox too), for the page that shows it. */
    fun place(id: String?): BrowsePlace? = when (id) {
        null -> null
        inbox?.id -> inbox
        else -> areas.firstNotNullOfOrNull { a -> a.lists.firstOrNull { it.id == id } }
    }

    /** A list's name by its id (the Inbox's too), for the page that shows it. */
    fun name(id: String?): String? = place(id)?.name

    companion object {
        /** Null for anything but a Browse model (the core's `loading`). */
        fun parse(json: JSONObject): BrowseModel? {
            if (!json.has("areas")) return null
            val areas = json.getJSONArray("areas").objects().map { a ->
                BrowseArea(
                    id = a.optString("id").takeUnless { a.isNull("id") },
                    name = a.optString("name").takeUnless { a.isNull("name") },
                    shared = a.optBoolean("shared"),
                    lists = a.getJSONArray("lists").objects().map(::place),
                    iconStored = a.text("iconStored"),
                    color = a.text("color"),
                    icon = a.optJSONObject("icon")?.let(::listGlyph),
                    legacy = a.optBoolean("legacy"),
                    inside = a.optJSONArray("inside")?.let { n -> (0 until n.length()).map(n::getString) }.orEmpty(),
                    mine = a.optBoolean("mine"),
                    movable = a.optJSONObject("movable")?.let { m -> Movable(m.getInt("at"), m.optBoolean("last")) },
                )
            }
            val smart = json.optJSONArray("smart")?.objects()?.map { v ->
                val count = v.optJSONObject("count")
                BrowseSmart(v.getString("view"), count?.optInt("late") ?: 0, count?.optInt("today") ?: 0)
            }.orEmpty()
            val filters = json.optJSONArray("filters")?.objects()?.map { BrowseFilter(it.getString("id"), it.optString("name"), it.optJSONObject("icon")?.let(::listGlyph)) }.orEmpty()
            val templates = json.optJSONArray("templates")?.objects()?.map {
                BrowseTemplate(it.getString("id"), it.optString("name"), it.text("icon"), it.text("color"))
            }.orEmpty()
            val me = json.optJSONObject("me")?.let { CardAssignee.of("me", "", true, it) }
            return BrowseModel(json.optJSONObject("inbox")?.let(::place), areas, json.optBoolean("headings"), json.text("freshColor"), smart, filters, templates, me)
        }

        private fun place(p: JSONObject): BrowsePlace {
            val count = p.optJSONObject("count")
            return BrowsePlace(
                p.getString("id"),
                p.getString("name"),
                count?.optInt("late") ?: 0,
                count?.optInt("today") ?: 0,
                p.optJSONObject("icon")?.let(::listGlyph),
                p.text("color"),
                p.text("iconStored"),
                p.optJSONArray("sections")?.objects()?.map { BrowseSection(it.getString("id"), it.optString("name")) }.orEmpty(),
                when (p.optString("reach")) {
                    "others" -> Reach.Others
                    "stays" -> Reach.Stays
                    else -> Reach.Own
                },
                p.optJSONArray("asks")?.objects()?.mapNotNull { d -> ShareAsk.of(d.optJSONObject("ask"))?.let { d.text("area") to it } }
                    ?.toMap().orEmpty(),
                marked = p.optBoolean("marked"),
                lookOnly = p.optBoolean("lookOnly"),
            )
        }

        private fun JSONObject.text(key: String): String? = optString(key).takeUnless { isNull(key) || it.isEmpty() }

        private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
    }
}
