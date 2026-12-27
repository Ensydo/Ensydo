package com.ensydo.nativeapp.screens.today

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.list.DoneSplit
import com.ensydo.nativeapp.screens.list.doneSplit
import com.ensydo.nativeapp.screens.list.ChipBar
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilters
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.groupFoldKey
import com.ensydo.nativeapp.screens.view.groupKeyOf
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.titleLinks
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import com.ensydo.nativeapp.ui.PlusGroup
import com.ensydo.nativeapp.ui.plusGroupOf
import org.json.JSONArray
import org.json.JSONObject

/** Today's name in the folds' keys, as the web's. */
private const val VIEW = "today"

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

/**
 * Which of Today's sections; its heading comes from the app's strings. [Group] is a group of
 * another grouping than by list (a day, a priority, a tag; the core's `GroupKey`), headed as a
 * view's group, or not at all for grouping none.
 */
enum class TodaySection { Pinned, Overdue, List, Group, Evening, Done }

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
    /** A [TodaySection.Group]'s heading, as a view's group's; null: none (grouping none). */
    val head: PartHead? = null,
    /** Folded away on this device: how many [rows] it has, which are left out ([TodayModel.folded]); null: it isn't. */
    val hidden: Int? = null,
    /** Completed's counts of each kind, when some of its tasks won't be done. */
    val completed: DoneSplit? = null,
) {
    val folded: Boolean get() = hidden != null

    /** How many rows it has, folded away or not. */
    val size: Int get() = hidden ?: rows.size

    /** It has a heading (all but a group of grouping none). */
    val headed: Boolean get() = section != TodaySection.Group || head != null

    /** The group + dragged beside its rows adds in; null: none does (Completed). */
    val plus: PlusGroup? get() = when (section) {
        TodaySection.Pinned -> PlusGroup("pinned")
        TodaySection.Overdue -> PlusGroup("overdue")
        TodaySection.Evening -> PlusGroup("evening")
        TodaySection.List -> PlusGroup("list", listId = key.removePrefix("list:"))
        TodaySection.Group -> plusGroupOf(head)
        TodaySection.Done -> null
    }
}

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
 * the core gives: pinned, overdue, the day's tasks by list (or by this device's grouping,
 * [options]), this evening, completed; overdue after this evening when View options put it at the
 * bottom. Empty sections are left out here, as the core leaves them empty. Above them, as the
 * web: the calendars' events of the day ([events], the Schedule), then the routines due today
 * ([routines], still to do first, each with its list's name); with Overdue on top, the pinned
 * and overdue groups go above the routines ([aboveRoutines]).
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
    /** View options as they apply (the core's `ListOptions`). */
    val options: ListOptions = DEFAULT_OPTIONS,
    /** The tasks completed today: what the Completed chip counts. */
    val doneCount: Int = 0,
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
    /** How many tasks Overdue's Reschedule moves (the core's `reschedule`: the overdue ones, pinned too); 0: no Reschedule. */
    val reschedule: Int = 0,
    /** What the filter bar offers: people and tags (the core's `filters`). */
    // @feature:tags.filter
    val filters: ListFilters = ListFilters(),
) {
    val windowed: Boolean get() = count >= 0

    /** The key [group] is folded by on this device (the web's); null: it doesn't fold (Completed, no heading). */
    // @feature:views.sort-group
    fun foldKey(group: TodayGroup): String? = when (group.section) {
        TodaySection.Pinned -> groupFoldKey(VIEW, options.group, PartHead.Pinned)
        TodaySection.Overdue -> "$VIEW:${options.group}:overdue"
        TodaySection.Evening -> "$VIEW:${options.group}:evening"
        TodaySection.List -> "$VIEW:${options.group}:${group.key.removePrefix("list:")}"
        TodaySection.Group -> groupFoldKey(VIEW, options.group, group.head)
        TodaySection.Done -> null
    }

    /** With the rows of the groups folded away ([folds]: their [foldKey]s) left out. */
    fun folded(folds: Set<String>): TodayModel =
        if (folds.isEmpty()) this else copy(groups = groups.map { g -> if (foldKey(g)?.let { it in folds } == true) g.copy(rows = emptyList(), hidden = g.rows.size) else g })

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

    /** Empty, and something was ticked off today (the core's `done`, whether shown or not): all done, not just empty. */
    val allDone: Boolean get() = empty && doneCount > 0

    /**
     * How many of [groups] go above the routines: with View options' Overdue on top, those up to
     * Overdue (pinned tasks even above it, the web's SmartView `overdueFirst`); else none.
     */
    val aboveRoutines: Int get() =
        if (options.view.overdue == "top") groups.indexOfFirst { it.section == TodaySection.Overdue } + 1 else 0

    /** The filter bar above the tasks. */
    val chips: ChipBar get() = ChipBar(filters, doneCount, options.doneMode)

    companion object {
        /** Today's options before the core sent any (its defaults: by date, by priority). */
        private val DEFAULT_OPTIONS = ListOptions("due", "priority", "asc", DoneMode.Off, emptyList(), emptyList())

        fun parse(json: JSONObject): TodayModel {
            val linked = RowRefs.of(json)
            val options = json.optJSONObject("options")?.let(ListModel::optionsOf) ?: DEFAULT_OPTIONS
            if (json.has("items")) return windowed(json, options, linked)
            val drops = HashMap<String, Any>()
            val groups = buildList<TodayGroup> {
                fun put(group: TodayGroup) {
                    if (group.rows.isNotEmpty()) add(group)
                }
                put(TodayGroup("pinned", TodaySection.Pinned, null, rows(json.optJSONArray("pinned"), linked)))
                val overdue = TodayGroup("overdue", TodaySection.Overdue, null, rows(json.optJSONArray("overdue"), linked))
                // Overdue at the bottom: after this evening, as the core's items have it.
                val bottom = options.view.overdue == "bottom"
                if (!bottom) put(overdue)
                val lists = json.optJSONArray("groups") ?: JSONArray()
                for (i in 0 until lists.length()) {
                    val g = lists.getJSONObject(i)
                    val group = group(g, linked)
                    put(group)
                    dropOf(g)?.let { drops[group.key] = it }
                }
                drops[EVENING] = EVENING
                put(TodayGroup(EVENING, TodaySection.Evening, null, rows(json.optJSONArray("evening"), linked)))
                if (bottom) put(overdue)
                // The Completed section, as the core's windows have it: only while the chip puts it there.
                if (options.doneMode == DoneMode.Section) put(TodayGroup("done", TodaySection.Done, null, rows(json.optJSONArray("done"), linked)))
            }
            // isNull: missing or null.
            val next = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt")
            return TodayModel(
                json.getString("today"),
                groups,
                next,
                ListRoutine.parseAll(json.optJSONArray("routines")),
                TodayEvents.parse(json.optJSONObject("events")),
                options = options,
                doneCount = json.optInt("doneCount", json.optJSONArray("done")?.length() ?: 0),
                slots = slots(json, drops),
                drops = drops,
                reschedule = json.optInt("reschedule"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }

        /** The core's batch `dropToday` value for This Evening. */
        private const val EVENING = "evening"

        /** A group's `drop`, null when it takes none. */
        private fun dropOf(g: JSONObject): Any? = g.opt("drop")?.takeIf { it != JSONObject.NULL }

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
         * One of the core's `TodayGroup`s: a list's (its `list` set: headed by the list) or another
         * grouping's, keyed by its `GroupKey`. (A model from before View options came to Today has
         * the list's fields on the group itself.)
         */
        private fun group(g: JSONObject, linked: RowRefs): TodayGroup {
            val rows = rows(g.optJSONArray("rows"), linked)
            val key = g.optJSONObject("key")
            val list = if (key == null) g else g.optJSONObject("list")
            if (list != null) return listGroup(list, rows)
            return keyGroup(requireNotNull(key), null, rows)
        }

        /** A list's group, headed by its name, icon and colour. */
        private fun listGroup(list: JSONObject, rows: List<TaskRow>, at: Int = -1) = TodayGroup(
            "list:" + list.getString("listId"), TodaySection.List, list.getString("name"), rows,
            icon = list.optJSONObject("icon")?.let(::listGlyph),
            color = list.takeIf { !it.isNull("color") }?.optString("color")?.ifEmpty { null },
            inbox = list.optBoolean("inbox"),
            at = at,
        )

        /** A group by its `GroupKey` (pinned's too), headed as a view's group: none for `all`. */
        private fun keyGroup(key: JSONObject, listName: String?, rows: List<TaskRow>, at: Int = -1): TodayGroup {
            val head = ListModel.groupHead(key)
            if (head == PartHead.Pinned) return TodayGroup("pinned", TodaySection.Pinned, null, rows, at = at)
            val named = if (head is PartHead.Group && head.kind == "list") head.copy(listName = listName.orEmpty()) else head
            return TodayGroup(groupKeyOf(key), TodaySection.Group, null, rows, at = at, head = named)
        }

        /**
         * Today read by windows (`screens/window.rs`): its parts as the core summed them up, each
         * with the window's rows read and placeholders for the others. Costs the window and the
         * parts, however many tasks Today has.
         */
        private fun windowed(json: JSONObject, options: ListOptions, linked: RowRefs): TodayModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val ps = json.getJSONArray("parts")
            val drops = HashMap<String, Any>()
            val groups = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { TaskRow.parse(items.getJSONObject(it - from).getJSONObject("task"), linked) }
                val rows = TodayRows(size, (lo - at).coerceAtLeast(0), read)
                val h = p.optJSONObject("head")
                val group = h?.optJSONObject("group")
                val list = h?.optJSONObject("todayList")
                when {
                    h == null -> TodayGroup("rows:$i", TodaySection.Group, null, rows, at = at)
                    group != null -> keyGroup(
                        group.getJSONObject("key"),
                        if (group.isNull("listName")) null else group.optString("listName"),
                        rows,
                        at,
                    )
                    h.has("done") -> TodayGroup("done", TodaySection.Done, null, rows, at = at, completed = doneSplit(p))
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
                options,
                json.optInt("doneCount"),
                slots = slots(json, drops),
                drops = drops,
                reschedule = json.optInt("reschedule"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }

        /** The core's `TaskRow`s, as the app's rows. */
        private fun rows(rows: JSONArray?, linked: RowRefs): List<TaskRow> {
            if (rows == null) return emptyList()
            return (0 until rows.length()).map { i -> TaskRow.parse(rows.getJSONObject(i), linked) }
        }
    }
}
