package com.ensydo.nativeapp.widget

import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/** A line of a widget's list. */
sealed interface WidgetItem {
    data class Task(val row: GlanceRow) : WidgetItem

    /** A heading over the tasks below it. */
    sealed interface Head : WidgetItem

    /** A section; [name] empty: untitled. */
    data class Section(val name: String) : Head

    /** A day of Upcoming. */
    data class Day(val day: DateFact) : Head

    /** Upcoming's tasks further away. */
    data object Later : Head

    /** The last line: how many tasks there are that it doesn't show. */
    data class More(val count: Int) : WidgetItem
}

/** What a list widget shows (the core's `GlanceList`): each day as the core worked it out, as [GlanceModel] has them. */
data class ListGlance(
    /** The list's name; null for the Inbox, Today and Upcoming, which the app words. */
    val name: String?,
    /** Null for Today and Upcoming. */
    val icon: ListGlyph?,
    val color: String?,
    /** Only looked at: no + (its rows say themselves that they have no box, [GlanceRow.viewOnly]). */
    val viewOnly: Boolean,
    val days: List<Day>,
    val timeFormat: String,
    /** The list is deleted, archived or not shared any more: nothing to show. */
    val gone: Boolean = false,
) {
    data class Day(val date: String, val items: List<WidgetItem>)

    /**
     * The lines on [today] (`YYYY-MM-DD`), without the occurrences in [ticked] and the headings left
     * empty by them. Past the last day the core worked out, that day's with plain dates: "tomorrow"
     * would be wrong by now.
     */
    fun on(today: String, ticked: Set<Pair<String, String>> = emptySet()): List<WidgetItem> {
        val day = days.lastOrNull { it.date <= today } ?: days.firstOrNull() ?: return emptyList()
        // As on the Today widget, a tick still on its way to the core shows at once.
        val filled = buildList {
            var head: WidgetItem.Head? = null
            for (item in day.items) when (item) {
                is WidgetItem.Head -> head = item
                is WidgetItem.Task -> if (item.row.id to item.row.occ !in ticked) {
                    head?.let(::add)
                    head = null
                    add(item)
                }
                is WidgetItem.More -> add(item)
            }
        }
        if (day.date >= today) return filled
        val byDay = filled.any { it is WidgetItem.Day || it == WidgetItem.Later }
        return filled.map { item ->
            when (item) {
                is WidgetItem.Day -> item.copy(day = item.day.copy(word = DATE))
                is WidgetItem.Task -> item.copy(row = item.row.copy(due = item.row.due?.copy(word = DATE), timeOnly = item.row.timeOnly && byDay))
                else -> item
            }
        }
    }

    companion object {
        /** A date as the core words one that's far away. */
        private const val DATE = "dateWithYear"

        private val GONE = ListGlance(null, null, null, viewOnly = false, days = emptyList(), timeFormat = "auto", gone = true)

        /** The core's model; null while it's another (loading). */
        fun parse(json: JSONObject): ListGlance? {
            if (json.optString("screen") == "missing") return GONE
            if (json.optString("screen") != "glanceList") return null
            val tasks = json.getJSONArray("tasks")
            return ListGlance(
                name = if (json.isNull("name")) null else json.getString("name"),
                icon = json.optJSONObject("icon")?.let(::listGlyph),
                color = if (json.isNull("color")) null else json.getString("color"),
                viewOnly = json.optBoolean("viewOnly"),
                days = json.getJSONArray("days").objects().map { day ->
                    val items = day.getJSONArray("items").objects().map { item(it, tasks) }
                    val more = day.optInt("more")
                    Day(day.getString("date"), if (more > 0) items + WidgetItem.More(more) else items)
                },
                timeFormat = json.optString("timeFormat", "auto"),
            )
        }

        private fun item(o: JSONObject, tasks: JSONArray): WidgetItem {
            if (o.getString("kind") == "task") {
                return WidgetItem.Task(GlanceModel.row(tasks.getJSONObject(o.getInt("at")), o).copy(timeOnly = o.optBoolean("timeOnly")))
            }
            val head = o.getJSONObject("head")
            return when (head.getString("kind")) {
                "section" -> WidgetItem.Section(head.optString("name"))
                "day" -> WidgetItem.Day(TaskRow.date(head.getJSONObject("day")))
                else -> WidgetItem.Later
            }
        }

        /** Takes occurrence [occ] of task [id] out of the core's model [json]; whether it was there. */
        fun drop(json: JSONObject, id: String, occ: String): Boolean {
            val tasks = json.optJSONArray("tasks") ?: return false
            val gone = tasks.objects().indexOfFirst { it.getString("id") == id && it.optString("occ") == occ }
            if (gone < 0) return false
            tasks.remove(gone)
            for (day in json.getJSONArray("days").objects()) {
                val left = JSONArray()
                for (item in day.getJSONArray("items").objects()) {
                    // A heading is left out with its last task as it's shown ([on]).
                    val at = item.optInt("at", -1)
                    if (at == gone) continue
                    left.put(if (at > gone) item.put("at", at - 1) else item)
                }
                day.put("items", left)
            }
            return true
        }
    }
}

/** A list a widget can be put on. */
data class GlanceListChoice(val id: String, val name: String, val icon: ListGlyph?, val color: String?)

/** Lists under their area; [name] null for Personal and, with [shared], Shared with you. */
data class GlanceArea(val name: String?, val shared: Boolean, val lists: List<GlanceListChoice>)

/** The lists there are to choose from (the core's `GlancePlaces`), as Browse has them. */
data class GlanceChoices(val headings: Boolean, val areas: List<GlanceArea>) {
    fun list(id: String): GlanceListChoice? = areas.firstNotNullOfOrNull { a -> a.lists.firstOrNull { it.id == id } }

    companion object {
        const val KEY = """{"screen":"glancePlaces"}"""

        fun parse(json: JSONObject): GlanceChoices? {
            if (json.optString("screen") != "glancePlaces") return null
            return GlanceChoices(
                json.optBoolean("headings"),
                json.getJSONArray("areas").objects().map { a ->
                    GlanceArea(
                        if (a.isNull("area")) null else a.getString("area"),
                        a.optBoolean("shared"),
                        a.getJSONArray("lists").objects().map { l ->
                            GlanceListChoice(l.getString("id"), l.optString("name"), l.optJSONObject("icon")?.let(::listGlyph), if (l.isNull("color")) null else l.getString("color"))
                        },
                    )
                },
            )
        }
    }
}

private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
