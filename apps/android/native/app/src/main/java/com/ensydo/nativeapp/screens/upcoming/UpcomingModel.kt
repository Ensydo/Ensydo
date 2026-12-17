package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.WindowRows
import com.ensydo.nativeapp.screens.today.TodayEvents
import org.json.JSONArray
import org.json.JSONObject

/**
 * A day of Upcoming's Schedule (calendars.rs `ScheduleDay`): its [date] and how far from today
 * ([days]: the heading's words), its [events] as Today's, seen from that day (their `count` is
 * Upcoming's, in [UpcomingEvents.count]).
 */
@Immutable
data class ScheduleDay(val date: String, val days: Long, val events: TodayEvents)

/**
 * The calendars' events of the week ahead (calendars.rs `UpcomingEvents`): the days with any, in
 * the core's order; [nextChangeAt] (ms) is when the core wants a `tick` (an event ends, or the day).
 */
@Immutable
data class UpcomingEvents(
    val days: List<ScheduleDay> = emptyList(),
    val nextChangeAt: Long? = null,
    /** How many events the days show (the core's): the Schedule heading's count; 0 shows no Schedule. */
    val count: Int = 0,
) {

    companion object {
        fun parse(json: JSONObject?): UpcomingEvents {
            if (json == null) return UpcomingEvents()
            val a = json.optJSONArray("days") ?: JSONArray()
            val days = (0 until a.length()).map { i ->
                val d = a.getJSONObject(i)
                ScheduleDay(d.getString("date"), d.getLong("days"), TodayEvents.parse(d))
            }
            val next = if (json.isNull("nextChangeAt")) null else json.getLong("nextChangeAt")
            return UpcomingEvents(days, next, json.optInt("count"))
        }
    }
}

/**
 * Upcoming as the core publishes it (crates/ensydo-core/src/screens/upcoming.rs `Upcoming`), in
 * the web's order: its pinned tasks, then overdue, each day of the week ahead, later, no date.
 * Each is a [ListPart] with its heading (a [PartHead.Group] of kind `overdue`, `day`, `later` or
 * `noDate`), as a list's groups are, so the page draws them with the list's headings and rows.
 * Above them, the calendars' [events] of the week by day. Nothing is cut, sorted or grouped here.
 */
@Immutable
data class UpcomingModel(
    /** The date, `YYYY-MM-DD`. */
    val today: String,
    val parts: List<ListPart>,
    /** Completed tasks that were in Upcoming (not shown: the web shows them with the Completed chip). */
    val doneCount: Int,
    /** Read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /** The calendars' events of the week, above the tasks (the Schedule). */
    val events: UpcomingEvents = UpcomingEvents(),
    /**
     * The groups without tasks a drag shows too (the core's `empty`: every day of the week, Later,
     * No date), each with the index in [parts] it goes before.
     */
    val slots: List<Pair<Int, ListPart>> = emptyList(),
    /**
     * What the core's batch `dropDay` takes for a task let go on each part, by its key (the core's
     * `drop`: a day's `{"on": date}`, `later`, `none`); a part without one (Pinned, Overdue) takes none.
     */
    val drops: Map<String, Any> = emptyMap(),
) {
    val windowed: Boolean get() = count >= 0

    /** What a drag shows: [parts] with the [slots] put in where the core says. */
    fun dragging(): UpcomingModel {
        if (slots.isEmpty()) return this
        val out = ArrayList<ListPart>(parts.size + slots.size)
        var s = 0
        for (i in 0..parts.size) {
            while (s < slots.size && slots[s].first <= i) out += slots[s++].second
            if (i < parts.size) out += parts[i]
        }
        return copy(parts = out, slots = emptyList())
    }

    val empty: Boolean get() = parts.all { it.rows.isEmpty() }

    companion object {
        fun parse(json: JSONObject): UpcomingModel {
            val today = json.getString("today")
            // The tasks its titles link to (the core's `linkedTasks`): their chips' titles.
            val linked = linkedTasks(json)
            if (json.has("items")) return windowed(json, today, linked)
            val drops = HashMap<String, Any>()
            val parts = buildList {
                val pinned = rows(json.optJSONArray("pinned"), linked)
                if (pinned.isNotEmpty()) add(ListPart(PINNED, PartHead.Pinned, pinned, pinned.count { !it.task.done }))
                val groups = json.optJSONArray("groups") ?: JSONArray()
                for (i in 0 until groups.length()) {
                    val g = groups.getJSONObject(i)
                    val head = dayHead(g)
                    dropOf(g)?.let { drops[keyOf(head)] = it }
                    val rows = rows(g.optJSONArray("rows"), linked)
                    add(ListPart(keyOf(head), head, rows, rows.count { !it.task.done }))
                }
            }
            val slots = slots(json, drops)
            return UpcomingModel(today, parts, json.optJSONArray("done")?.length() ?: 0, slots = slots, drops = drops, events = UpcomingEvents.parse(json.optJSONObject("events")))
        }

        /** A group's `drop`, null when it takes none. */
        private fun dropOf(g: JSONObject): Any? = g.opt("drop")?.takeIf { it != JSONObject.NULL }

        /** The core's `empty`: each group without tasks, and the part it goes before. */
        private fun slots(json: JSONObject, drops: MutableMap<String, Any>): List<Pair<Int, ListPart>> {
            val a = json.optJSONArray("empty") ?: return emptyList()
            return (0 until a.length()).map { i ->
                val g = a.getJSONObject(i)
                val head = dayHead(g)
                dropOf(g)?.let { drops[keyOf(head)] = it }
                g.getInt("before") to ListPart(keyOf(head), head, emptyList(), 0)
            }
        }

        /**
         * Upcoming read by windows (`screens/window.rs`): the parts as the core summed them up, each
         * with the window's rows read and placeholders for the others. Costs the window and the
         * parts, however many tasks are coming up.
         */
        private fun windowed(json: JSONObject, today: String, linked: Map<String, LinkedTask>): UpcomingModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val ps = json.getJSONArray("parts")
            val drops = HashMap<String, Any>()
            val parts = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { PartRow(task(items.getJSONObject(it - from).getJSONObject("task"), linked), 0) }
                val h = p.optJSONObject("head")
                val head = when {
                    h == null -> null
                    h.has("day") -> dayHead(h.getJSONObject("day")).also { d -> dropOf(h.getJSONObject("day"))?.let { drops[keyOf(d)] = it } }
                    else -> PartHead.Pinned
                }
                ListPart(if (head == null) "rows:$i" else keyOf(head), head, WindowRows(size, (lo - at).coerceAtLeast(0), read), p.getInt("open"), at)
            }
            return UpcomingModel(today, parts, json.optInt("doneCount"), json.getInt("count"), events = UpcomingEvents.parse(json.optJSONObject("events")), slots = slots(json, drops), drops = drops)
        }

        private const val PINNED = "pinned"

        /** A group's heading from the core's `DayGroup` (`kind`, `date`, `days`). */
        private fun dayHead(g: JSONObject): PartHead.Group {
            val kind = when (val k = g.getString("kind")) {
                "none" -> "noDate"
                else -> k
            }
            return PartHead.Group(
                kind = kind,
                date = if (g.isNull("date")) null else g.optString("date").ifEmpty { null },
                days = g.optLong("days"),
                priority = 0,
                tag = null,
                listName = null,
            )
        }

        /** A part's stable key: its kind, and a day's date. */
        private fun keyOf(head: PartHead): String = when (head) {
            is PartHead.Group -> if (head.date != null) "day:" + head.date else head.kind
            else -> PINNED
        }

        private fun rows(a: JSONArray?, linked: Map<String, LinkedTask>): List<PartRow> =
            if (a == null) emptyList() else (0 until a.length()).map { PartRow(task(a.getJSONObject(it), linked), 0) }

        private fun task(t: JSONObject, linked: Map<String, LinkedTask>) = TaskRow.parse(t, linked)
    }
}
