package com.ensydo.nativeapp.screens.view

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.list.doneSplit
import com.ensydo.nativeapp.screens.list.ChipBar
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilters
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.WindowRows
import com.ensydo.nativeapp.screens.list.folded
import com.ensydo.nativeapp.screens.list.groupFoldKey
import com.ensydo.nativeapp.screens.tags.TagColour
import org.json.JSONArray
import org.json.JSONObject

/**
 * A view of tasks from every list as the core publishes it (crates/ensydo-core/src/screens/views.rs
 * `ViewScreen`): a tag's view, Anytime, Someday or a saved filter (with its description). Its groups in the
 * core's order, each a [ListPart] with the list's heading (none for grouping none, the core's
 * `all`; a list's group named by its list), then the Completed section when the Completed chip
 * puts them there. Nothing is cut, sorted or grouped here.
 */
@Immutable
data class ViewPageModel(
    /** The core's `ViewKind`'s `kind`: `tag`, `anytime`, `someday`, `filter`; `notes` for the Notes view ([notesModel]). */
    val kind: String,
    /** A saved filter's name; null for the others. */
    val name: String?,
    val options: ListOptions,
    val parts: List<ListPart>,
    /** Its completed tasks (what the Completed chip counts). */
    val doneCount: Int,
    /** Whether the Completed chip is offered. */
    val offersDone: Boolean,
    /** Read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /** A saved filter's id; null for the others. */
    val id: String? = null,
    /** A saved filter's description as stored (markdown); empty when it has none. */
    val description: String = "",
    /** The tasks this device has that links in the page point to, by code: the description's chips. */
    val linked: Map<String, LinkedTask> = emptyMap(),
    /** A tag's view: the tag's colour (its heading's icon is in it); null for the others. */
    val tagColor: TagColour? = null,
    /** The Notes view's: when a note moves from This week to Earlier (ms; a `tick` then); null for the others. */
    val nextChangeAt: Long? = null,
    /** What the filter bar offers: people and tags (the core's `filters`). */
    // @feature:tags.filter
    val filters: ListFilters = ListFilters(),
) {
    /** A saved filter's page: its description goes under its title. */
    val filter: Boolean get() = kind == "filter"

    val windowed: Boolean get() = count >= 0

    /** The key [part] is folded by on this device (the web's: one for every tag's view, one for every filter's); null: it doesn't fold. */
    // @feature:views.sort-group
    fun foldKey(part: ListPart): String? = groupFoldKey(kind, options.group, part.head)

    /** With the rows of the groups folded away ([folds]: their [foldKey]s) left out. */
    fun folded(folds: Set<String>): ViewPageModel = if (folds.isEmpty()) this else copy(parts = parts.folded(folds, ::foldKey))

    /** No open task to show (a Completed section alone doesn't count). */
    val empty: Boolean get() = parts.all { it.head == PartHead.Completed || it.rows.isEmpty() && !it.folded }

    /** The filter bar above the tasks. */
    val chips: ChipBar get() = ChipBar(filters, doneCount, options.doneMode, offersDone)

    companion object {
        fun parse(json: JSONObject): ViewPageModel {
            val view = json.getJSONObject("view")
            val kind = view.getString("kind")
            val id = if (kind == "filter") view.optString("id") else null
            // @feature:notes.list-description
            val description = if (json.isNull("description")) "" else json.optString("description")
            val name = if (json.isNull("name")) null else json.optString("name").ifEmpty { null }
            val options = ListModel.optionsOf(json.getJSONObject("options"))
            val offersDone = json.optBoolean("offersDone")
            // The tasks its titles link to (the core's `linkedTasks`): their chips' titles.
            val linked = RowRefs.of(json)
            val filters = ListFilters.parse(json.optJSONObject("filters"))
            // @feature:tags.view
            val tagColor = TagColour.parse(json.optJSONObject("tagColor"))
            if (json.has("items")) return windowed(json, kind, name, options, offersDone, linked).copy(id = id, description = description, linked = linked.tasks, tagColor = tagColor, filters = filters)
            val parts = buildList {
                val groups = json.optJSONArray("groups") ?: JSONArray()
                for (i in 0 until groups.length()) {
                    val g = groups.getJSONObject(i)
                    val key = g.getJSONObject("key")
                    val rows = rows(g.optJSONArray("rows"), linked)
                    add(ListPart(groupKeyOf(key), groupHeadOf(key, g), rows, rows.count { !it.task.done }))
                }
                // The Completed section, as the core's windows have it: only while the chip puts it there.
                if (options.doneMode == DoneMode.Section) {
                    val done = rows(json.optJSONArray("done"), linked)
                    add(ListPart(DONE, PartHead.Completed, done, done.size))
                }
            }
            return ViewPageModel(kind, name, options, parts, json.optInt("doneCount", json.optJSONArray("done")?.length() ?: 0), offersDone, id = id, description = description, linked = linked.tasks, tagColor = tagColor, filters = filters)
        }

        /**
         * A view read by windows (`screens/window.rs`): the parts as the core summed them up, each
         * with the window's rows read and placeholders for the others. Costs the window and the
         * parts, however many tasks the view has.
         */
        private fun windowed(
            json: JSONObject,
            kind: String,
            name: String?,
            options: ListOptions,
            offersDone: Boolean,
            linked: RowRefs,
        ): ViewPageModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val ps = json.getJSONArray("parts")
            val parts = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { PartRow(TaskRow.parse(items.getJSONObject(it - from).getJSONObject("task"), linked), 0) }
                val h = p.optJSONObject("head")
                val group = h?.optJSONObject("group")
                val done = h?.optJSONObject("done")
                val rows = WindowRows(size, (lo - at).coerceAtLeast(0), read)
                when {
                    group != null -> {
                        val key = group.getJSONObject("key")
                        ListPart(groupKeyOf(key), groupHeadOf(key, group), rows, p.getInt("open"), at)
                    }
                    // The Completed heading counts what it holds, as a list's does.
                    done != null -> ListPart(DONE, PartHead.Completed, rows, done.optInt("count"), at, completed = doneSplit(p))
                    else -> ListPart("rows:$i", null, rows, p.getInt("open"), at)
                }
            }
            return ViewPageModel(kind, name, options, parts, json.optInt("doneCount"), offersDone, json.getInt("count"))
        }

        private const val DONE = "done"

        private fun rows(a: JSONArray?, linked: RowRefs): List<PartRow> =
            if (a == null) emptyList() else (0 until a.length()).map { PartRow(TaskRow.parse(a.getJSONObject(it), linked), 0) }
    }
}

/** A group's stable key, from the core's `GroupKey`: its kind, and what tells it from the others of its kind. */
fun groupKeyOf(key: JSONObject): String {
    val kind = key.getString("kind")
    val which = when (kind) {
        "day" -> key.optString("date")
        "priority" -> key.optInt("priority").toString()
        "tag" -> key.optString("tag")
        "list" -> key.optString("id")
        else -> return kind
    }
    return "$kind:$which"
}

/** A group's heading from the core's `GroupKey` (none for `all`); a list's names its list ([group]'s `listName`). */
internal fun groupHeadOf(key: JSONObject, group: JSONObject): PartHead? {
    val h = ListModel.groupHead(key)
    val listName = if (group.isNull("listName")) null else group.optString("listName")
    return if (h is PartHead.Group && h.kind == "list") h.copy(listName = listName.orEmpty()) else h
}
