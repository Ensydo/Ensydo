package com.ensydo.nativeapp.screens.board

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.upcoming.ScheduleDay
import org.json.JSONArray
import org.json.JSONObject

/** A card: a top-level task and its subtasks' rows under it, as the core put them. */
@Immutable
data class BoardCard(val row: PartRow, val subtasks: List<PartRow>) {
    val id: String get() = row.task.id
}

/**
 * A board's column (the core's `BoardColumn`). [part]: the list's part a card dropped here goes
 * to (`none`, `sec:<id>`), null for a group's column (a date, priority or tag: sorted, so cards
 * aren't dropped into it). [head]: a section's or group's heading; null for the tasks without a
 * section, named after the list while it has no sections (the shell words it).
 */
@Immutable
data class BoardColumn(
    val key: String,
    val part: String?,
    val head: PartHead?,
    val cards: List<BoardCard>,
    val count: Int,
    /** On a smart view's board: the core's key of the column (its JSON), what a drop out of or into it names. */
    val group: String? = null,
    /** On a smart view's board: a card of another column can be let go in it (the core's `drops`). */
    val drops: Boolean = false,
    /** On a smart view's board by date: its day's calendar events, above its cards; not in [count]. */
    val events: ScheduleDay? = null,
) {
    /** The first card's place in the column's lazy list: after the events, which are one item. */
    val first: Int get() = if (events == null) 0 else 1

    /** A new task's section in this column (`""`: none), null for a group's. */
    val section: String? get() = when {
        part == "none" -> ""
        part != null -> part.removePrefix("sec:")
        else -> null
    }
}

/**
 * A list's board as the core publishes it (crates/ensydo-core/src/screens/board.rs `BoardScreen`):
 * its columns in order, each card with its subtasks, and the completed tasks for the Completed
 * column, which shows while [doneColumn] and the Completed chip is on (on a phone, as the web).
 * Its [routines] are its first column, before the tasks' (the web's `ListHabits` `column`).
 * Nothing is cut, sorted or filtered here.
 */
@Immutable
data class BoardModel(
    val id: String,
    val name: String,
    val options: ListOptions,
    val hasSections: Boolean,
    val columns: List<BoardColumn>,
    val done: List<TaskRow>,
    val doneColumn: Boolean,
    /** The list's routines (the core's `routines`): none while the filter's Types hides them. */
    val routines: List<ListRoutine> = emptyList(),
    /** A smart view's: the calendars' events in a Schedule column, before all others; none when they're in their days' columns. */
    val schedule: List<ScheduleDay> = emptyList(),
) {
    /** There's nothing to show a column for. */
    val empty: Boolean get() = columns.isEmpty() && routines.isEmpty() && schedule.isEmpty()

    companion object {
        fun parse(json: JSONObject): BoardModel {
            val linked = RowRefs.of(json)
            val (hasSections, columns) = columnsOf(json, linked)
            val d = json.optJSONArray("done") ?: JSONArray()
            return BoardModel(
                id = json.getString("id"),
                name = json.getString("name"),
                options = ListModel.optionsOf(json.getJSONObject("options")),
                hasSections = hasSections,
                columns = columns,
                done = (0 until d.length()).map { TaskRow.parse(d.getJSONObject(it), linked) },
                doneColumn = json.optBoolean("doneColumn"),
                routines = ListRoutine.parseAll(json.optJSONArray("routines")),
            )
        }

        /**
         * [json]'s `columns` (the core's `BoardColumn`s), named from its `sections`; and whether
         * it has sections. An area's board reads each list's column with it too.
         */
        internal fun columnsOf(json: JSONObject, linked: RowRefs): Pair<Boolean, List<BoardColumn>> {
            val sections = json.optJSONArray("sections") ?: JSONArray()
            val ids = (0 until sections.length()).map { sections.getJSONObject(it).getString("id") }
            val names = (0 until sections.length()).associate { sections.getJSONObject(it).let { s -> s.getString("id") to s.optString("name") } }
            val cs = json.getJSONArray("columns")
            val columns = (0 until cs.length()).map { i ->
                val c = cs.getJSONObject(i)
                val k = c.getJSONObject("key")
                val rows = ListModel.partRows(c.getJSONArray("rows"), linked)
                val count = c.optInt("count")
                when (k.getString("kind")) {
                    "section" -> {
                        val id = k.getString("id")
                        val at = ids.indexOf(id)
                        BoardColumn("sec:$id", "sec:$id", PartHead.Section(id, names[id].orEmpty(), at == 0, at == ids.lastIndex), cards(rows), count)
                    }
                    "group" -> {
                        val g = k.getJSONObject("group")
                        BoardColumn("group:$g", null, ListModel.groupHead(g), cards(rows), count)
                    }
                    else -> BoardColumn("none", "none", null, cards(rows), count)
                }
            }
            return ids.isNotEmpty() to columns
        }

        /** The core's rows into cards: each top-level row with the deeper rows after it. */
        internal fun cards(rows: List<PartRow>): List<BoardCard> {
            val out = ArrayList<BoardCard>()
            var top: PartRow? = null
            val subs = ArrayList<PartRow>()
            for (r in rows) {
                if (r.depth == 0) {
                    top?.let { out.add(BoardCard(it, subs.toList())) }
                    top = r
                    subs.clear()
                } else if (top != null) {
                    subs.add(r)
                }
            }
            top?.let { out.add(BoardCard(it, subs.toList())) }
            return out
        }
    }
}
