package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * A list in Browse: the Inbox or an area's list, with its open count, its icon and its colour as
 * stored (crates/ensydo-core/src/screens/browse.rs). Its counts are 0 while Settings hides them.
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
    /** How much of it is done (`listProgress`); null: no pie (the Inbox, or Settings hides them). */
    val progress: ListProgress? = null,
)

/** A list's progress pie as the core worked it out: the wedge in thousandths, the label's percent, all done. */
@Immutable
data class ListProgress(val thousandths: Int, val percent: Int, val full: Boolean)

/** A list's section, as Move to offers it. */
@Immutable
data class BrowseSection(val id: String, val name: String)

/** An area and its lists; [name] null for "Shared with you" ([shared]) and the unnamed personal one. */
@Immutable
data class BrowseArea(val id: String?, val name: String?, val shared: Boolean, val lists: List<BrowsePlace>)

/** A smart view Browse shows (the core's `Smart`: `today`, `upcoming`, `assigned`) with its counts. */
@Immutable
data class BrowseSmart(val view: String, val late: Int, val today: Int)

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
    /** Settings' "Show task counts in the sidebar" (the counts above already follow it). */
    val showCounts: Boolean = true,
    /** Settings' "Show list progress in the sidebar" (the places' [BrowsePlace.progress] already follow it). */
    val showProgress: Boolean = false,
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
                )
            }
            val smart = json.optJSONArray("smart")?.objects()?.map { v ->
                val count = v.optJSONObject("count")
                BrowseSmart(v.getString("view"), count?.optInt("late") ?: 0, count?.optInt("today") ?: 0)
            }.orEmpty()
            return BrowseModel(
                json.optJSONObject("inbox")?.let(::place), areas, json.optBoolean("headings"), json.text("freshColor"), smart,
                json.optBoolean("showCounts", true), json.optBoolean("showProgress"),
            )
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
                p.optJSONObject("progress")?.let { ListProgress(it.optInt("thousandths"), it.optInt("percent"), it.optBoolean("full")) },
            )
        }

        private fun JSONObject.text(key: String): String? = optString(key).takeUnless { isNull(key) || it.isEmpty() }

        private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
    }
}
