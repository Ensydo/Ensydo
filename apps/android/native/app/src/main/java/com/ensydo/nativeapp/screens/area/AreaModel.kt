package com.ensydo.nativeapp.screens.area

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.list.DoneMode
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
    /** The Completed chip, as the area's look says. */
    val doneMode: DoneMode = DoneMode.Off,
    /** What the chip counts (completed subtasks of open tasks, the area's own completed tasks): it shows while on or not 0. */
    val doneTotal: Int = 0,
    /** The area's own completed tasks while the chip is on: the Completed section (id `done`), at the end. */
    val done: AreaPart? = null,
) {
    val windowed: Boolean get() = count >= 0

    /** The parts in the page's order: its lists, then the Completed section when there is one. */
    val parts: List<AreaPart> get() = if (done == null) lists else lists + done

    /** The Completed chip shows: on, or something to count. */
    val chip: Boolean get() = doneMode != DoneMode.Off || doneTotal > 0

    companion object {
        fun parse(json: JSONObject): AreaModel {
            // The tasks its titles link to (the core's `linkedTasks`): their chips' titles.
            val linked = linkedTasks(json)
            val windowed = json.has("items")
            val parts = if (windowed) windowed(json, linked) else whole(json, linked)
            return AreaModel(
                json.getString("id"),
                json.getString("name"),
                json.optJSONObject("icon")?.let(::listGlyph),
                color(json),
                parts.filter { it.id != DONE },
                if (windowed) json.getInt("count") else -1,
                json.optString("layout") == "board",
                json.optJSONObject("options")?.let(ListModel::optionsOf),
                DoneMode.of(json.optString("doneMode")),
                json.optInt("doneTotal"),
                parts.firstOrNull { it.id == DONE },
            )
        }

        /** The Completed section's id among the parts. */
        const val DONE = "done"

        /** The whole screen (before the first window is asked for): every list with all its rows. */
        private fun whole(json: JSONObject, linked: Map<String, LinkedTask>): List<AreaPart> {
            val ls = json.optJSONArray("lists") ?: return emptyList()
            val parts = (0 until ls.length()).map { i ->
                val p = ls.getJSONObject(i)
                heading(p, ListModel.partRows(p.getJSONArray("rows"), linked), -1)
            }
            val done = json.optJSONArray("done")?.takeIf { it.length() > 0 } ?: return parts
            return parts + completed(ListModel.partRows(done, linked), -1)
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
                val rows = WindowRows(size, (lo - at).coerceAtLeast(0), read)
                val sublist = p.getJSONObject("head").optJSONObject("sublist")
                if (sublist == null) completed(rows, at) else heading(sublist, rows, at)
            }
        }

        /** The Completed section (its heading the core's `completed`) over [rows]. */
        private fun completed(rows: List<PartRow>, at: Int) = AreaPart(DONE, "", null, null, 0, rows, at)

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
