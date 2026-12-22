package com.ensydo.nativeapp.screens.area

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.WindowRows
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONObject

/**
 * An area's page as the core publishes it (crates/ensydo-core/src/screens/area.rs `AreaScreen`):
 * its lists in the sidebar's order, each a heading with its open tasks, subtasks under them. Read
 * by windows as a list is (`screens/window.rs`): each list's heading is a `sublist` item, its
 * rows `row` items. Nothing is cut, sorted, grouped or counted here.
 */
@Immutable
data class AreaModel(
    val id: String,
    val name: String,
    val icon: ListGlyph?,
    val color: String?,
    val lists: List<AreaPart>,
    /** Read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /** Laid out as a board on this device (the core's `layout`): its columns are the [AreaBoardModel]'s. */
    val board: Boolean = false,
    /** View options as they apply (the core's `options`): no grouping, no Completed column. */
    val options: ListOptions? = null,
) {
    val windowed: Boolean get() = count >= 0

    companion object {
        fun parse(json: JSONObject): AreaModel {
            // The tasks its titles link to (the core's `linkedTasks`): their chips' titles.
            val linked = linkedTasks(json)
            val windowed = json.has("items")
            return AreaModel(
                json.getString("id"),
                json.getString("name"),
                json.optJSONObject("icon")?.let(::listGlyph),
                color(json),
                if (windowed) windowed(json, linked) else whole(json, linked),
                if (windowed) json.getInt("count") else -1,
                json.optString("layout") == "board",
                json.optJSONObject("options")?.let(ListModel::optionsOf),
            )
        }

        /** The whole screen (before the first window is asked for): every list with all its rows. */
        private fun whole(json: JSONObject, linked: Map<String, LinkedTask>): List<AreaPart> {
            val ls = json.optJSONArray("lists") ?: return emptyList()
            return (0 until ls.length()).map { i ->
                val p = ls.getJSONObject(i)
                heading(p, ListModel.partRows(p.getJSONArray("rows"), linked), -1)
            }
        }

        /**
         * The parts as the core summed them up, each with the window's rows read and placeholders
         * for the others. Costs the window and the parts, however many tasks the area holds.
         */
        private fun windowed(json: JSONObject, linked: Map<String, LinkedTask>): List<AreaPart> {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val ps = json.getJSONArray("parts")
            return (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                // The window's rows of this part: items from..from+n against at..at+size.
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { ListModel.partRow(items.getJSONObject(it - from).getJSONObject("row"), linked) }
                heading(p.getJSONObject("head").getJSONObject("sublist"), WindowRows(size, (lo - at).coerceAtLeast(0), read), at)
            }
        }

        /** A colour as stored; null for none (`null` in the JSON). */
        private fun color(o: JSONObject): String? = if (o.isNull("color")) null else o.optString("color").ifEmpty { null }

        /** A list's heading (the core's `AreaPart`, or its `sublist` item) over [rows]. */
        private fun heading(h: JSONObject, rows: List<PartRow>, at: Int) = AreaPart(
            h.getString("id"),
            h.getString("name"),
            h.optJSONObject("icon")?.let(::listGlyph),
            color(h),
            h.getInt("open"),
            rows,
            at,
        )
    }
}

/**
 * A list of the area: its heading (which opens it) and its open tasks; [at]: where its rows start
 * among the core's items (-1 when read whole).
 */
@Immutable
data class AreaPart(
    val id: String,
    val name: String,
    val icon: ListGlyph?,
    val color: String?,
    val open: Int,
    val rows: List<PartRow>,
    val at: Int = -1,
)
