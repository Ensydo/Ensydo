package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import org.json.JSONArray
import org.json.JSONObject

/** What a part's heading says; the screen words it. */
@Immutable
sealed interface PartHead {
    data object Pinned : PartHead
    data class Section(val id: String, val name: String) : PartHead
    data object Completed : PartHead

    /** A group of another grouping: the core's `GroupKey` (`kind` and its fields). */
    data class Group(val kind: String, val date: String?, val days: Long, val priority: Int, val tag: String?, val listName: String?) : PartHead
}

/** A row of a part: the task, how deep under its parent it sits. */
@Immutable
data class PartRow(val task: TaskRow, val depth: Int)

/**
 * A run of rows under one heading, in the order the core gave. [head] null: no heading (the tasks
 * without a section, or grouping none). [open] is how many of its tasks are open.
 */
@Immutable
data class ListPart(val key: String, val head: PartHead?, val rows: List<PartRow>, val open: Int)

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
 * A list's screen as the core publishes it (crates/ensydo-core/src/screens/list.rs `ListScreen`),
 * cut into the parts the page draws: Pinned, the tasks without a section, each section (empty
 * ones too), or the groups of another grouping, then the Completed section. The core's order
 * is kept; nothing is sorted or filtered here.
 */
@Immutable
data class ListModel(
    val id: String,
    val name: String,
    val options: ListOptions,
    val parts: List<ListPart>,
    /** Completed tasks and completed subtasks: what the Completed chip counts. */
    val doneCount: Int,
) {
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
            val done = rows(json.optJSONArray("done"))
            val parts = buildList {
                if (options.group == "section") {
                    addAll(byGroup(id, json.getJSONArray("rows"), json.optJSONArray("sections")))
                } else {
                    val groups = json.optJSONArray("groups") ?: JSONArray()
                    for (i in 0 until groups.length()) {
                        val g = groups.getJSONObject(i)
                        val key = g.getJSONObject("key")
                        val head = when (key.getString("kind")) {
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
                        val rows = partRows(g.getJSONArray("rows"))
                        add(ListPart("grp:$i", head, rows, rows.count { !it.task.done && it.depth == 0 }))
                    }
                }
                if (options.doneMode == DoneMode.Section && done.isNotEmpty()) {
                    val rows = done.map { PartRow(it, 0) }
                    add(ListPart("done", PartHead.Completed, rows, rows.size))
                }
            }
            return ListModel(id, json.getString("name"), options, parts, done.size + json.optInt("doneSubtasks"))
        }

        /** Pinned, then the tasks without a section, then every section in order (empty ones too). */
        private fun byGroup(listId: String, rows: JSONArray, sections: JSONArray?): List<ListPart> {
            val pinned = ArrayList<PartRow>()
            val loose = ArrayList<PartRow>()
            val bySection = LinkedHashMap<String, ArrayList<PartRow>>()
            val named = ArrayList<Pair<String, String>>()
            for (i in 0 until (sections?.length() ?: 0)) {
                val s = sections!!.getJSONObject(i)
                named.add(s.getString("id") to s.optString("name"))
                bySection[s.getString("id")] = ArrayList()
            }
            // A subtask shown under its parent goes where its parent is.
            var current: ArrayList<PartRow> = loose
            for (i in 0 until rows.length()) {
                val r = rows.getJSONObject(i)
                val depth = r.optInt("depth")
                val row = PartRow(taskOf(r.getJSONObject("task")), depth)
                val apart = !r.isNull("apart")
                if (depth > 0 && !apart) {
                    current.add(row)
                    continue
                }
                val section = if (r.isNull("section")) null else r.getString("section")
                current = when {
                    r.optBoolean("pinned") -> pinned
                    section != null -> bySection[section] ?: loose
                    else -> loose
                }
                current.add(row)
            }
            fun open(l: List<PartRow>) = l.count { !it.task.done && it.depth == 0 }
            return buildList {
                if (pinned.isNotEmpty()) add(ListPart("pinned", PartHead.Pinned, pinned, open(pinned)))
                if (loose.isNotEmpty()) add(ListPart("none", null, loose, open(loose)))
                for ((sid, name) in named) {
                    val l = bySection.getValue(sid)
                    add(ListPart("sec:$sid", PartHead.Section(sid, name), l, open(l)))
                }
            }
        }

        private fun partRows(a: JSONArray): List<PartRow> = (0 until a.length()).map { i ->
            val r = a.getJSONObject(i)
            PartRow(taskOf(r.getJSONObject("task")), r.optInt("depth"))
        }

        private fun rows(a: JSONArray?): List<TaskRow> =
            if (a == null) emptyList() else (0 until a.length()).map { taskOf(a.getJSONObject(it)) }

        private fun taskOf(t: JSONObject) = TaskRow(t.getString("id"), t.getString("title"), t.getBoolean("done"), t.getString("listId"))

        private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).map { a.getString(it) }
    }
}
