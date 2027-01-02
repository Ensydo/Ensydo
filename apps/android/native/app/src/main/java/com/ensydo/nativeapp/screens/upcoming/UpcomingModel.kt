package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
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
import com.ensydo.nativeapp.screens.today.TodayEvents
import com.ensydo.nativeapp.screens.view.groupHeadOf
import com.ensydo.nativeapp.screens.view.groupKeyOf
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * A day of Upcoming's Schedule (calendars.rs `ScheduleDay`): its [date] and how far from today
 * ([days]: the heading's words), its [events] as Today's, seen from that day (their `count` is
 * Upcoming's, in [UpcomingEvents.count]).
 */
@Immutable
data class ScheduleDay(val date: String, val days: Long, val events: TodayEvents) {
    companion object {
        fun parse(json: JSONObject) = ScheduleDay(json.getString("date"), json.getLong("days"), TodayEvents.parse(json))

        fun parseAll(a: JSONArray?): List<ScheduleDay> = if (a == null) emptyList() else (0 until a.length()).map { parse(a.getJSONObject(it)) }
    }
}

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
    /** Each day's events go under its group among the tasks (grouped by date), not in a Schedule above them (the core's `byDay`). */
    val byDay: Boolean = false,
) {

    companion object {
        fun parse(json: JSONObject?): UpcomingEvents {
            if (json == null) return UpcomingEvents()
            val days = ScheduleDay.parseAll(json.optJSONArray("days"))
            val next = if (json.isNull("nextChangeAt")) null else json.getLong("nextChangeAt")
            return UpcomingEvents(days, next, json.optInt("count"), json.optBoolean("byDay"))
        }
    }
}

/**
 * Upcoming as the core publishes it (crates/ensydo-core/src/screens/upcoming.rs `Upcoming`), in
 * the web's order: its pinned tasks, then overdue, each day of the week ahead, later, no date.
 * Each is a [ListPart] with its heading (a [PartHead.Group] of kind `overdue`, `day`, `later` or
 * `noDate`), as a list's groups are, so the page draws them with the list's headings and rows.
 * Grouped otherwise by this device's View options ([options]), the core's `parts` (a view's
 * groups) stand for the days; then the Completed section while the chip puts it there. Above
 * them, the calendars' [events] of the week by day. Nothing is cut, sorted or grouped here.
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
    /** View options as they apply (the core's `ListOptions`). */
    val options: ListOptions = DEFAULT_OPTIONS,
    /** What the filter bar offers: people and tags (the core's `filters`). */
    // @feature:tags.filter
    val filters: ListFilters = ListFilters(),
) {
    val windowed: Boolean get() = count >= 0

    /** The filter bar above the tasks. */
    val chips: ChipBar get() = ChipBar(filters, doneCount, options.doneMode)

    /** The key [part] is folded by on this device (the web's); null: it doesn't fold. */
    // @feature:views.sort-group
    fun foldKey(part: ListPart): String? = groupFoldKey("upcoming", options.group, part.head)

    /** With the rows of the groups folded away ([folds]: their [foldKey]s) left out. */
    fun folded(folds: Set<String>): UpcomingModel = if (folds.isEmpty()) this else copy(parts = parts.folded(folds, ::foldKey))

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

    /**
     * With a heading for [date], a day from today on without tasks (one picked in the week strip):
     * the core's own slot in the week ahead, before Later beyond it.
     */
    fun withDay(date: String): UpcomingModel {
        val key = dayKey(date)
        if (parts.any { it.key == key }) return this
        val slot = slots.firstOrNull { it.second.key == key }
        val at = slot?.first ?: parts.indexOfFirst { it.key == LATER || it.key == NO_DATE }.let { if (it < 0) parts.size else it }
        val days = ChronoUnit.DAYS.between(LocalDate.parse(today), LocalDate.parse(date))
        val part = slot?.second ?: ListPart(key, PartHead.Group("day", date, days, 0, null, null), emptyList(), 0)
        return copy(parts = parts.take(at) + part + parts.drop(at), slots = emptyList())
    }

    val empty: Boolean get() = parts.all { it.head == PartHead.Completed || it.rows.isEmpty() && !it.folded && eventsOf(it) == null }

    /** The events under [part]'s heading: its day's, grouped by date ([UpcomingEvents.byDay]) and not folded; else null. */
    fun eventsOf(part: ListPart): ScheduleDay? {
        if (!events.byDay || part.folded) return null
        val date = (part.head as? PartHead.Group)?.takeIf { it.kind == "day" }?.date ?: return null
        return events.days.firstOrNull { it.date == date }
    }

    companion object {
        /** Upcoming's options before the core sent any (its defaults: by date, by date). */
        private val DEFAULT_OPTIONS = ListOptions("due", "due", "asc", DoneMode.Off, emptyList(), emptyList())

        fun parse(json: JSONObject): UpcomingModel {
            val today = json.getString("today")
            // The tasks its titles link to (the core's `linkedTasks`): their chips' titles.
            val linked = RowRefs.of(json)
            val options = json.optJSONObject("options")?.let(ListModel::optionsOf) ?: DEFAULT_OPTIONS
            if (json.has("items")) return windowed(json, today, options, linked)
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
                // Grouped otherwise: a view's groups (a pinned one among them stands for the pinned tasks above).
                val others = json.optJSONArray("parts") ?: JSONArray()
                for (i in 0 until others.length()) {
                    val g = others.getJSONObject(i)
                    val key = g.getJSONObject("key")
                    val rows = rows(g.optJSONArray("rows"), linked)
                    val part = ListPart(groupKeyOf(key), groupHeadOf(key, g), rows, rows.count { !it.task.done })
                    if (part.key == PINNED) removeAll { it.key == PINNED }
                    add(part)
                }
                // The Completed section, as the core's windows have it: only while the chip puts it there.
                if (options.doneMode == DoneMode.Section) {
                    val done = rows(json.optJSONArray("done"), linked)
                    add(ListPart(DONE, PartHead.Completed, done, done.size))
                }
            }
            val slots = slots(json, drops)
            return UpcomingModel(
                today, parts, json.optInt("doneCount", json.optJSONArray("done")?.length() ?: 0), slots = slots, drops = drops,
                events = UpcomingEvents.parse(json.optJSONObject("events")), options = options,
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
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
        private fun windowed(json: JSONObject, today: String, options: ListOptions, linked: RowRefs): UpcomingModel {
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
                val group = h?.optJSONObject("group")
                val done = h?.optJSONObject("done")
                val rows = WindowRows(size, (lo - at).coerceAtLeast(0), read)
                when {
                    h == null -> ListPart("rows:$i", null, rows, p.getInt("open"), at)
                    h.has("day") -> {
                        val d = dayHead(h.getJSONObject("day"))
                        dropOf(h.getJSONObject("day"))?.let { drops[keyOf(d)] = it }
                        ListPart(keyOf(d), d, rows, p.getInt("open"), at)
                    }
                    // A pinned group's, or one of another grouping (a view's group).
                    group != null -> {
                        val key = group.getJSONObject("key")
                        val head = groupHeadOf(key, group)
                        ListPart(if (head == null) "rows:$i" else groupKeyOf(key), head, rows, p.getInt("open"), at)
                    }
                    // The Completed heading counts what it holds, as a list's does.
                    done != null -> ListPart(DONE, PartHead.Completed, rows, done.optInt("count"), at, completed = doneSplit(p))
                    else -> ListPart("rows:$i", null, rows, p.getInt("open"), at)
                }
            }
            return UpcomingModel(
                today, parts, json.optInt("doneCount"), json.getInt("count"), events = UpcomingEvents.parse(json.optJSONObject("events")),
                slots = slots(json, drops), drops = drops, options = options,
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }

        private const val PINNED = "pinned"
        internal const val DONE = "done"
        internal const val LATER = "later"
        internal const val NO_DATE = "noDate"

        /** The key of [date]'s part. */
        internal fun dayKey(date: String) = "day:$date"

        /** A group's heading from the core's `DayGroup` (`kind`, `date`, `days`). */
        private fun dayHead(g: JSONObject): PartHead.Group {
            val kind = when (val k = g.getString("kind")) {
                "none" -> NO_DATE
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
            is PartHead.Group -> if (head.date != null) dayKey(head.date) else head.kind
            else -> PINNED
        }

        private fun rows(a: JSONArray?, linked: RowRefs): List<PartRow> =
            if (a == null) emptyList() else (0 until a.length()).map { PartRow(task(a.getJSONObject(it), linked), 0) }

        private fun task(t: JSONObject, linked: RowRefs) = TaskRow.parse(t, linked)
    }
}
