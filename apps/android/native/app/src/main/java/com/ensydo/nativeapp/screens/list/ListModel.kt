package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.titleLinks
import org.json.JSONArray
import org.json.JSONObject

/** What a part's heading says; the screen words it. */
@Immutable
sealed interface PartHead {
    data object Pinned : PartHead
    /** A section; [first] and [last] among the list's (the core's: its ⋯ moves it no further). */
    data class Section(val id: String, val name: String, val first: Boolean = false, val last: Boolean = false) : PartHead
    data object Completed : PartHead

    /** A group of another grouping: the core's `GroupKey` (`kind` and its fields). */
    data class Group(val kind: String, val date: String?, val days: Long, val priority: Int, val tag: String?, val listName: String?) : PartHead
}

/**
 * A row of a part: the task, how deep under its parent it sits. [placeholder]: a row of a long
 * list outside the window read so far (its task is blank); drawn as an empty row of the same
 * height until its window comes.
 */
@Immutable
data class PartRow(val task: TaskRow, val depth: Int, val placeholder: Boolean = false)

/**
 * A part's rows of a long list read by windows: [size] rows, of which those from [lo] are
 * [read]; the others are placeholders. Equal when the same rows were read, without walking
 * the placeholders.
 */
class WindowRows(override val size: Int, private val lo: Int, private val read: List<PartRow>) : AbstractList<PartRow>() {
    override fun get(index: Int): PartRow {
        if (index !in 0 until size) throw IndexOutOfBoundsException("$index of $size")
        val row = if (index >= lo) read.getOrNull(index - lo) else null
        return row ?: PartRow(TaskRow("#$index", "", false, ""), 0, placeholder = true)
    }

    // Equal only to another window's rows (comparing with a whole list would walk the placeholders):
    // a model read by windows is never equal to one read whole, which only redraws it once.
    override fun equals(other: Any?): Boolean =
        other is WindowRows && size == other.size && lo == other.lo && read == other.read

    override fun hashCode(): Int = (size * 31 + lo) * 31 + read.hashCode()
}

/**
 * A run of rows under one heading, in the order the core gave. [head] null: no heading (the tasks
 * without a section, or grouping none). [open] is how many of its tasks are open. [at]: a long
 * list's, where its first row is among the core's items (`screens/window.rs`); -1 when the whole
 * model was read.
 */
@Immutable
data class ListPart(val key: String, val head: PartHead?, val rows: List<PartRow>, val open: Int, val at: Int = -1)

@Immutable
data class ListOptions(
    val group: String,
    val sort: String,
    val dir: String,
    val doneMode: DoneMode,
    val groupings: List<String>,
    val sortings: List<String>,
)

/**
 * A list's screen as the core publishes it (crates/ensydo-core/src/screens/list.rs `ListScreen`):
 * the parts the page draws, as the core cut them (Pinned, the tasks without a section, each
 * section, empty ones too, or the groups of another grouping, then the Completed section).
 * Nothing is cut, sorted or filtered here.
 */
@Immutable
data class ListModel(
    val id: String,
    val name: String,
    val options: ListOptions,
    val parts: List<ListPart>,
    /** Completed tasks and completed subtasks: what the Completed chip counts. */
    val doneCount: Int,
    /** A long list read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /** It's the Inbox (no Edit, Archive or Delete). */
    val inbox: Boolean = false,
    /** It's archived (its menu offers to take it out). */
    val archived: Boolean = false,
    /** The filter chips (Types, Assigned to, Tags). */
    val filters: ListFilters = ListFilters(),
) {
    /** Read by windows ([count] and each part's `at` are the core's item indices). */
    val windowed: Boolean get() = count >= 0

    companion object {
        fun parse(json: JSONObject): ListModel {
            val id = json.getString("id")
            val o = json.getJSONObject("options")
            val options = ListOptions(
                group = o.getString("group"),
                sort = o.getString("sort"),
                dir = o.getString("dir"),
                doneMode = DoneMode.of(o.optString("doneMode")),
                groupings = strings(o.optJSONArray("groupings")),
                sortings = strings(o.optJSONArray("sortings")),
            )
            val linked = linkedTasks(json)
            if (json.has("items")) return windowed(json, id, options, linked)
            val ps = json.optJSONArray("parts") ?: JSONArray()
            val parts = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                ListPart(p.getString("key"), head(p.optJSONObject("head")), partRows(p.getJSONArray("rows"), linked), p.getInt("open"))
            }
            val done = json.optJSONArray("done")?.length() ?: 0
            return ListModel(
                id, json.getString("name"), options, parts, done + json.optInt("doneSubtasks"),
                inbox = json.optBoolean("inbox"), archived = json.optBoolean("archived"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }

        /**
         * A long list's head and window (`screens/window.rs`): the parts as the core summed them up,
         * each with the window's rows read and placeholders for the others. Costs the window and
         * the parts, whatever the list's length.
         */
        private fun windowed(json: JSONObject, id: String, options: ListOptions, linked: Map<String, LinkedTask>): ListModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val parts = json.getJSONArray("parts")
            val out = (0 until parts.length()).map { i ->
                val p = parts.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                // The window's rows of this part: items from..from+n against at..at+size.
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { partRow(items.getJSONObject(it - from).getJSONObject("row"), linked) }
                val head = p.optJSONObject("head")?.optJSONObject("head")
                ListPart(p.getString("key"), head(head), WindowRows(size, (lo - at).coerceAtLeast(0), read), p.getInt("open"), at)
            }
            return ListModel(
                id, json.getString("name"), options, out,
                json.optInt("doneCount") + json.optInt("doneSubtasks"), json.getInt("count"),
                inbox = json.optBoolean("inbox"), archived = json.optBoolean("archived"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }

        /** A part's heading (the core's `PartHead`); null: none. */
        private fun head(h: JSONObject?): PartHead? = when (h?.getString("kind")) {
            "pinned" -> PartHead.Pinned
            "section" -> PartHead.Section(h.getString("id"), h.optString("name"), h.optBoolean("first"), h.optBoolean("last"))
            "completed" -> PartHead.Completed
            "group" -> groupHead(h.getJSONObject("key"))
            else -> null
        }

        private fun groupHead(key: JSONObject): PartHead? = when (key.getString("kind")) {
            "pinned" -> PartHead.Pinned
            "all" -> null
            else -> PartHead.Group(
                kind = key.getString("kind"),
                date = key.optString("date").ifEmpty { null },
                days = key.optLong("days"),
                priority = key.optInt("priority"),
                tag = key.optString("tag").ifEmpty { null },
                listName = null,
            )
        }

        private fun partRow(r: JSONObject, linked: Map<String, LinkedTask>) = PartRow(taskOf(r.getJSONObject("task"), linked), r.optInt("depth"))

        private fun partRows(a: JSONArray, linked: Map<String, LinkedTask>): List<PartRow> =
            (0 until a.length()).map { partRow(a.getJSONObject(it), linked) }

        private fun taskOf(t: JSONObject, linked: Map<String, LinkedTask>) = TaskRow.parse(t, linked)

        private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).map { a.getString(it) }
    }
}
