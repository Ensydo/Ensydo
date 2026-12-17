package com.ensydo.nativeapp.screens.today

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.titleLinks
import org.json.JSONArray
import org.json.JSONObject

/** Which of Today's sections; its heading comes from the app's strings. */
enum class TodaySection { Pinned, Overdue, List, Evening, Done }

/** One of Today's sections: its kind, the list's name for [TodaySection.List], its rows. */
@Immutable
data class TodayGroup(val key: String, val section: TodaySection, val name: String?, val rows: List<TaskRow>)

/**
 * Today as the core publishes it (crates/ensydo-core/src/screens/today.rs `Today`), in the order
 * the web shows it: pinned, overdue, the day's tasks by list, this evening, completed. Empty
 * sections are left out here, as the core leaves them empty. Routines and calendar events are
 * their screens' workers' to add (their rows are in the same model).
 */
@Immutable
data class TodayModel(
    val date: String,
    val groups: List<TodayGroup>,
    /** When the day ends (ms): the core wants a `tick` then. */
    val nextDayAt: Long? = null,
) {
    val empty: Boolean get() = groups.none { it.section != TodaySection.Done }

    companion object {
        fun parse(json: JSONObject): TodayModel {
            val linked = linkedTasks(json)
            val groups = buildList {
                fun add(key: String, section: TodaySection, name: String?, rows: JSONArray?) {
                    val parsed = rows(rows, linked)
                    if (parsed.isNotEmpty()) add(TodayGroup(key, section, name, parsed))
                }
                add("pinned", TodaySection.Pinned, null, json.optJSONArray("pinned"))
                add("overdue", TodaySection.Overdue, null, json.optJSONArray("overdue"))
                val lists = json.optJSONArray("groups") ?: JSONArray()
                for (i in 0 until lists.length()) {
                    val g = lists.getJSONObject(i)
                    add("list:" + g.getString("listId"), TodaySection.List, g.getString("name"), g.optJSONArray("rows"))
                }
                add("evening", TodaySection.Evening, null, json.optJSONArray("evening"))
                add("done", TodaySection.Done, null, json.optJSONArray("done"))
            }
            // isNull: missing or null.
            val next = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt")
            return TodayModel(json.getString("today"), groups, next)
        }

        /** The core's `TaskRow`s, as the app's rows. */
        private fun rows(rows: JSONArray?, linked: Map<String, LinkedTask>): List<TaskRow> {
            if (rows == null) return emptyList()
            return (0 until rows.length()).map { i -> TaskRow.parse(rows.getJSONObject(i), linked) }
        }
    }
}
