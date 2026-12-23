package com.ensydo.nativeapp.screens.view

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.list.ListFilters
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.WindowRows
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Notes view's model from the core's (crates/ensydo-core/src/screens/notes.rs `NotesScreen`,
 * read whole or by windows: `screens/window.rs`, each row a `{"note":…}`), as a [ViewPageModel]
 * of kind `notes`: its groups in the core's order (Pinned, This week, Earlier, or as View options
 * group), each note's row with its first lines ([PartRow.description], the core's `preview`).
 * Nothing is cut, sorted or grouped here. [nextChangeAt]: when a note moves from This week to
 * Earlier (the core's; a `tick` then).
 */
// @feature:notes.view
fun notesModel(json: JSONObject): ViewPageModel {
    val options = ListModel.optionsOf(json.getJSONObject("options"))
    val linked = linkedTasks(json)
    // @feature:tags.filter
    val filters = ListFilters.parse(json.optJSONObject("filters"))
    val next = if (json.isNull("nextChangeAt")) null else json.optLong("nextChangeAt")
    if (json.has("items")) {
        val from = json.getInt("from")
        val items = json.getJSONArray("items")
        val ps = json.getJSONArray("parts")
        val parts = (0 until ps.length()).map { i ->
            val p = ps.getJSONObject(i)
            val at = p.getInt("at")
            val size = p.getInt("rows")
            val lo = maxOf(at, from)
            val hi = minOf(at + size, from + items.length())
            val read = (lo until hi).map { noteRow(items.getJSONObject(it - from).getJSONObject("note"), linked) }
            val rows = WindowRows(size, (lo - at).coerceAtLeast(0), read)
            val group = p.optJSONObject("head")?.optJSONObject("group")
            if (group != null) {
                val key = group.getJSONObject("key")
                ListPart(groupKeyOf(key), groupHeadOf(key, group), rows, p.getInt("open"), at)
            } else {
                ListPart("rows:$i", null, rows, p.getInt("open"), at)
            }
        }
        return ViewPageModel(NOTES, null, options, parts, 0, false, json.getInt("count"), linked = linked, nextChangeAt = next, filters = filters)
    }
    val groups = json.optJSONArray("groups") ?: JSONArray()
    val parts = (0 until groups.length()).map { i ->
        val g = groups.getJSONObject(i)
        val key = g.getJSONObject("key")
        val a = g.optJSONArray("rows") ?: JSONArray()
        val rows = (0 until a.length()).map { noteRow(a.getJSONObject(it), linked) }
        ListPart(groupKeyOf(key), groupHeadOf(key, g), rows, rows.size)
    }
    return ViewPageModel(NOTES, null, options, parts, 0, false, linked = linked, nextChangeAt = next, filters = filters)
}

/** A note's row: the task's, with its first lines (the core's `preview`) as its description, one line each. */
private fun noteRow(r: JSONObject, linked: Map<String, LinkedTask>): PartRow {
    val preview = r.optJSONArray("preview")
    val lines = if (preview == null) emptyList() else (0 until preview.length()).map { preview.getString(it) }
    return PartRow(TaskRow.parse(r, linked), 0, description = lines.joinToString("\n").ifEmpty { null })
}

/** The Notes view's model kind. */
const val NOTES = "notes"
