package com.ensydo.nativeapp.screens.today

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.titleLinks
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * An external calendar's event as Today shows it (crates/ensydo-core/src/screens/calendars.rs
 * `EventRow`): what the row draws, its time as the core worked it out from today.
 */
@Immutable
data class TodayEvent(
    /** `calendar id/occurrence key`: its details' key too. */
    val key: String,
    /** '' if none (drawn "Untitled"). */
    val title: String,
    /** The calendar's colour (a palette name). */
    val color: String,
    /** Marked free: its dot hollow. */
    val free: Boolean,
    /** A video call's link: the row shows a camera. */
    val joinUrl: String?,
    /** When it starts (ms): where the "now" line goes. */
    val startMs: Long,
    /** A timed event that has ended: drawn faint and struck through. */
    val past: Boolean,
    val time: EventTime,
)

/** Today's events (`TodayEvents`): those over the whole day on top, then the day's, in the core's order. */
@Immutable
data class TodayEvents(
    val chips: List<TodayEvent> = emptyList(),
    val rows: List<TodayEvent> = emptyList(),
    /** When one of them ends (ms): the core wants a `tick` then. */
    val nextChangeAt: Long? = null,
    /** How many (the core's): the Schedule heading's count; 0 shows no Schedule. */
    val count: Int = 0,
) {

    companion object {
        fun parse(json: JSONObject?): TodayEvents {
            if (json == null) return TodayEvents()
            fun rows(key: String): List<TodayEvent> {
                val a = json.optJSONArray(key) ?: return emptyList()
                return (0 until a.length()).map { i ->
                    val e = a.getJSONObject(i)
                    TodayEvent(
                        key = e.getString("key"),
                        title = e.getString("title"),
                        color = e.getString("color"),
                        free = e.getBoolean("free"),
                        joinUrl = if (e.isNull("joinUrl")) null else e.getString("joinUrl"),
                        startMs = e.getLong("startMs"),
                        past = e.getBoolean("past"),
                        time = CalendarEventModel.timeOf(e.getJSONObject("time")),
                    )
                }
            }
            val next = if (json.isNull("nextChangeAt")) null else json.getLong("nextChangeAt")
            return TodayEvents(rows("chips"), rows("rows"), next, json.optInt("count"))
        }
    }
}

/** Which of Today's sections; its heading comes from the app's strings. */
enum class TodaySection { Pinned, Overdue, List, Evening, Done }

/** One of Today's sections: its kind, the list's name for [TodaySection.List], its rows. */
@Immutable
data class TodayGroup(
    val key: String,
    val section: TodaySection,
    val name: String?,
    val rows: List<TaskRow>,
    /** A list's group: the list's icon, colour (as stored) and whether it's the Inbox, for its heading. */
    val icon: ListGlyph? = null,
    val color: String? = null,
    val inbox: Boolean = false,
    /** Read by windows: where its first row is among the core's items (`screens/window.rs`); -1 when read whole. */
    val at: Int = -1,
)

/**
 * A group's rows of Today read by windows: [size] rows, of which those from [lo] are [read]; the
 * others are placeholders ([isPlaceholder]), drawn as an empty row until their window comes.
 * Equal when the same rows were read, without walking the placeholders.
 */
class TodayRows(override val size: Int, private val lo: Int, private val read: List<TaskRow>) : AbstractList<TaskRow>() {
    override fun get(index: Int): TaskRow {
        if (index !in 0 until size) throw IndexOutOfBoundsException("$index of $size")
        val row = if (index >= lo) read.getOrNull(index - lo) else null
        return row ?: TaskRow(PLACEHOLDER + index, "", false, "")
    }

    override fun equals(other: Any?): Boolean =
        other is TodayRows && size == other.size && lo == other.lo && read == other.read

    override fun hashCode(): Int = (size * 31 + lo) * 31 + read.hashCode()

    companion object {
        /** A placeholder's id starts with it; the core's ids never do (as [com.ensydo.nativeapp.screens.list.WindowRows]'). */
        private const val PLACEHOLDER = "#"

        fun isPlaceholder(t: TaskRow) = t.id.startsWith(PLACEHOLDER)
    }
}

/**
 * Today as the core publishes it (crates/ensydo-core/src/screens/today.rs `Today`), in the order
 * the web shows it: pinned, overdue, the day's tasks by list, this evening, completed. Empty
 * sections are left out here, as the core leaves them empty. Above them, as the web: the
 * calendars' events of the day ([events], the Schedule), then the routines due today ([routines],
 * still to do first, each with its list's name).
 */
@Immutable
data class TodayModel(
    val date: String,
    val groups: List<TodayGroup>,
    /** When the day ends (ms): the core wants a `tick` then. */
    val nextDayAt: Long? = null,
    /** The routines due today, in the core's order (`todayRoutines`). */
    val routines: List<ListRoutine> = emptyList(),
    val events: TodayEvents = TodayEvents(),
    /** Read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /**
     * The groups without tasks a drag shows too (the core's `empty`: every shown list without tasks
     * today, This Evening when it has none), each with the index in [groups] it goes before.
     */
    val slots: List<Pair<Int, TodayGroup>> = emptyList(),
    /**
     * What the core's batch `dropToday` takes for a task let go on each group, by its key (the core's
     * `drop`: a list's `{"list": id}`, This Evening's `evening`); Pinned, Overdue and Completed take none.
     */
    val drops: Map<String, Any> = emptyMap(),
) {
    val windowed: Boolean get() = count >= 0

    /** What a drag shows: [groups] with the [slots] put in where the core says. */
    fun dragging(): TodayModel {
        if (slots.isEmpty()) return this
        val out = ArrayList<TodayGroup>(groups.size + slots.size)
        var s = 0
        for (i in 0..groups.size) {
            while (s < slots.size && slots[s].first <= i) out += slots[s++].second
            if (i < groups.size) out += groups[i]
        }
        return copy(groups = out, slots = emptyList())
    }

    /** When the core wants its next `tick`: the day's end or an event's, whichever is first. */
    val nextTickAt: Long? get() = listOfNotNull(nextDayAt, events.nextChangeAt).minOrNull()

    val empty: Boolean get() = routines.isEmpty() && groups.none { it.section != TodaySection.Done }

    /** Empty, and something was ticked off today (the core's Done section has rows): all done, not just empty. */
    val allDone: Boolean get() = empty && groups.any { it.section == TodaySection.Done }

    companion object {
        fun parse(json: JSONObject): TodayModel {
            val linked = linkedTasks(json)
            if (json.has("items")) return windowed(json, linked)
            val drops = HashMap<String, Any>()
            val groups = buildList {
                fun add(key: String, section: TodaySection, name: String?, rows: JSONArray?, list: JSONObject? = null) {
                    val parsed = rows(rows, linked)
                    if (parsed.isNotEmpty()) {
                        add(
                            TodayGroup(
                                key, section, name, parsed,
                                icon = list?.optJSONObject("icon")?.let(::listGlyph),
                                color = list?.takeIf { !it.isNull("color") }?.optString("color")?.ifEmpty { null },
                                inbox = list?.optBoolean("inbox") == true,
                            ),
                        )
                    }
                }
                add("pinned", TodaySection.Pinned, null, json.optJSONArray("pinned"))
                add("overdue", TodaySection.Overdue, null, json.optJSONArray("overdue"))
                val lists = json.optJSONArray("groups") ?: JSONArray()
                for (i in 0 until lists.length()) {
                    val g = lists.getJSONObject(i)
                    add("list:" + g.getString("listId"), TodaySection.List, g.getString("name"), g.optJSONArray("rows"), g)
                    dropOf(g)?.let { drops["list:" + g.getString("listId")] = it }
                }
                add("evening", TodaySection.Evening, null, json.optJSONArray("evening"))
                drops["evening"] = EVENING
                add("done", TodaySection.Done, null, json.optJSONArray("done"))
            }
            // isNull: missing or null.
            val next = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt")
            return TodayModel(
                json.getString("today"),
                groups,
                next,
                ListRoutine.parseAll(json.optJSONArray("routines")),
                TodayEvents.parse(json.optJSONObject("events")),
                slots = slots(json, drops),
                drops = drops,
            )
        }

        /** The core's batch `dropToday` value for This Evening. */
        private const val EVENING = "evening"

        /** A group's `drop`, null when it takes none. */
        private fun dropOf(g: JSONObject): Any? = g.opt("drop")?.takeIf { it != JSONObject.NULL }

        /** A list's group from the core's `ListGroup` (its heading's fields), with [rows]. */
        private fun listGroup(list: JSONObject, rows: List<TaskRow>, at: Int = -1) = TodayGroup(
            "list:" + list.getString("listId"), TodaySection.List, list.getString("name"), rows,
            icon = list.optJSONObject("icon")?.let(::listGlyph),
            color = list.takeIf { !it.isNull("color") }?.optString("color")?.ifEmpty { null },
            inbox = list.optBoolean("inbox"),
            at = at,
        )

        /** The core's `empty`: each group without tasks, and the group it goes before. */
        private fun slots(json: JSONObject, drops: MutableMap<String, Any>): List<Pair<Int, TodayGroup>> {
            val a = json.optJSONArray("empty") ?: return emptyList()
            return (0 until a.length()).map { i ->
                val e = a.getJSONObject(i)
                val list = e.optJSONObject("list")
                val group = if (list == null) TodayGroup(EVENING, TodaySection.Evening, null, emptyList()) else listGroup(list, emptyList())
                dropOf(e)?.let { drops[group.key] = it }
                e.getInt("before") to group
            }
        }

        /**
         * Today read by windows (`screens/window.rs`): its parts as the core summed them up, each
         * with the window's rows read and placeholders for the others. Costs the window and the
         * parts, however many tasks Today has.
         */
        private fun windowed(json: JSONObject, linked: Map<String, LinkedTask>): TodayModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val ps = json.getJSONArray("parts")
            val drops = HashMap<String, Any>()
            val groups = (0 until ps.length()).mapNotNull { i ->
                val p = ps.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { TaskRow.parse(items.getJSONObject(it - from).getJSONObject("task"), linked) }
                val rows = TodayRows(size, (lo - at).coerceAtLeast(0), read)
                val h = p.optJSONObject("head") ?: return@mapNotNull null
                val list = h.optJSONObject("todayList")
                when {
                    h.has("group") -> TodayGroup("pinned", TodaySection.Pinned, null, rows, at = at)
                    h.has("done") -> TodayGroup("done", TodaySection.Done, null, rows, at = at)
                    list != null -> listGroup(list, rows, at).also { g -> dropOf(list)?.let { drops[g.key] = it } }
                    h.optJSONObject("heading")?.optString("name") == "evening" -> TodayGroup(EVENING, TodaySection.Evening, null, rows, at = at)
                    else -> TodayGroup("overdue", TodaySection.Overdue, null, rows, at = at)
                }
            }
            val next = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt")
            drops[EVENING] = EVENING
            return TodayModel(
                json.getString("today"),
                groups,
                next,
                ListRoutine.parseAll(json.optJSONArray("routines")),
                TodayEvents.parse(json.optJSONObject("events")),
                json.getInt("count"),
                slots = slots(json, drops),
                drops = drops,
            )
        }

        /** The core's `TaskRow`s, as the app's rows. */
        private fun rows(rows: JSONArray?, linked: Map<String, LinkedTask>): List<TaskRow> {
            if (rows == null) return emptyList()
            return (0 until rows.length()).map { i -> TaskRow.parse(rows.getJSONObject(i), linked) }
        }
    }
}
