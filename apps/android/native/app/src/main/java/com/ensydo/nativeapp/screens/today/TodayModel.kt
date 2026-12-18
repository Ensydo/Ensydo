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
)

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
) {
    /** When the core wants its next `tick`: the day's end or an event's, whichever is first. */
    val nextTickAt: Long? get() = listOfNotNull(nextDayAt, events.nextChangeAt).minOrNull()

    val empty: Boolean get() = routines.isEmpty() && groups.none { it.section != TodaySection.Done }

    companion object {
        fun parse(json: JSONObject): TodayModel {
            val linked = linkedTasks(json)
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
                }
                add("evening", TodaySection.Evening, null, json.optJSONArray("evening"))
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
            )
        }

        /** The core's `TaskRow`s, as the app's rows. */
        private fun rows(rows: JSONArray?, linked: Map<String, LinkedTask>): List<TaskRow> {
            if (rows == null) return emptyList()
            return (0 until rows.length()).map { i -> TaskRow.parse(rows.getJSONObject(i), linked) }
        }
    }
}
