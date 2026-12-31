package com.ensydo.nativeapp.widget

import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import org.json.JSONObject

/** A row of a widget's: the task, which occurrence its box ticks off ([occ]) and what's said of its date. */
data class GlanceRow(
    val id: String,
    /** Empty: untitled. */
    val title: String,
    /** 0 (none) to 3 (high). */
    val priority: Int,
    val occ: String,
    /** Null: nothing to say. */
    val due: DateFact?,
    val late: Boolean,
    /** Of [due] only the time is said: where the row stands says the day. */
    val timeOnly: Boolean = !late,
    /** In a list the user may only look at: no box. */
    val viewOnly: Boolean = false,
)

/**
 * What the Today widget shows (the core's `Glance` screen, crates/ensydo-core/src/screens/glance.rs):
 * the rows of today and of the days after it, as the core worked each of them out, so that the
 * widget is right after a midnight with the app closed.
 */
data class GlanceModel(val days: List<Day>, val timeFormat: String) {
    data class Day(val date: String, val rows: List<GlanceRow>)

    /**
     * The rows on [today] (`YYYY-MM-DD`). Past the last day the core worked out (the app not
     * opened and nothing synced for a week), that day's without their dates, whose words ("yesterday")
     * would be wrong by now.
     */
    fun on(today: String): List<GlanceRow> {
        val day = days.lastOrNull { it.date <= today } ?: days.firstOrNull() ?: return emptyList()
        return if (day.date < today) day.rows.map { it.copy(due = null) } else day.rows
    }

    companion object {
        const val KEY = """{"screen":"glance"}"""

        /** The core's model; null while it's another (loading). */
        fun parse(json: JSONObject): GlanceModel? {
            if (json.optString("screen") != "glance") return null
            val tasks = json.getJSONArray("tasks")
            val days = json.getJSONArray("days")
            return GlanceModel(
                days = (0 until days.length()).map { days.getJSONObject(it) }.map { day ->
                    val rows = day.getJSONArray("rows")
                    // A day's rows are of the first tasks, in their order.
                    Day(day.getString("date"), (0 until rows.length()).map { row(tasks.getJSONObject(it), rows.getJSONObject(it)) })
                },
                timeFormat = json.optString("timeFormat", "auto"),
            )
        }

        /** Takes occurrence [occ] of task [id] out of the core's model [json]; whether it was there. */
        fun drop(json: JSONObject, id: String, occ: String): Boolean {
            val tasks = json.getJSONArray("tasks")
            val at = (0 until tasks.length()).firstOrNull { i -> tasks.getJSONObject(i).let { it.getString("id") == id && it.optString("occ") == occ } } ?: return false
            tasks.remove(at)
            // A day's rows are of the first tasks: one that doesn't reach it stays as it is.
            val days = json.getJSONArray("days")
            for (i in 0 until days.length()) days.getJSONObject(i).getJSONArray("rows").remove(at)
            return true
        }

        internal fun row(t: JSONObject, r: JSONObject) = GlanceRow(
            id = t.getString("id"),
            title = t.optString("title"),
            priority = t.optInt("priority"),
            occ = t.optString("occ"),
            due = r.optJSONObject("due")?.let(TaskRow::date),
            late = r.optBoolean("late"),
            viewOnly = t.optBoolean("viewOnly"),
        )
    }
}
