package com.ensydo.nativeapp.reminders

import androidx.compose.runtime.Immutable
import com.ensydo.shared.Alarms
import org.json.JSONObject

/**
 * One reminder the phone fires itself (the core's alarms screen, `crates/ensydo-core/src/screens/alarms.rs`):
 * a task's start or deadline reminder, a snooze, a routine's time or its streak's last call.
 */
@Immutable
data class Alarm(
    override val id: String,
    /** When it fires (ms), in the zone the core was given. */
    val fixedAt: Long,
    /** Its wall-clock time ("YYYY-MM-DDTHH:mm") when it's floating (all but a snooze). */
    override val local: String?,
    /** What for: `start`, `deadline`, `snooze`, `habit`, `streak`. */
    val source: String,
    /** Which occurrence: a task's start date ("" without one), a routine's day. */
    val occ: String,
    /** The task's title or the routine's name ("" when it has none, or the core had no subject). */
    val title: String,
    /** Of a routine: Done checks it in, and there's no snooze. */
    val habit: Boolean,
    /** The task's list's name, "" for the Inbox; null for a routine. */
    val list: String?,
    /** The task's list is the Inbox. */
    val inbox: Boolean,
    /** The overdue nudge's facts (`source` `nudge`); null for any other. */
    val nudge: Overdue? = null,
) : Alarms.Due {
    /**
     * A floating one goes by its wall clock in the phone's zone now, which may not be the one the
     * core worked it out in (the zone changed since): reading the time the core gave, not a new one.
     */
    override val at: Long get() = Alarms.instant(local).takeIf { it != 0L } ?: fixedAt
}

/**
 * What's overdue on a morning's nudge (the core's `alarms::Nudge`), as the notification words it
 * (`nudge-text.ts`): [tasks] overdue, the first of their [titles] ("" untitled), the [routines]
 * behind.
 */
@Immutable
data class Overdue(val tasks: Int, val titles: List<String>, val routines: List<Behind>)

/** A routine behind: [why] `due` (days past due) or `missed` (due days missed in a row). */
@Immutable
data class Behind(val name: String, val why: String, val days: Int)

/** The core's alarms screen as values, in the core's order. */
object AlarmsModel {
    /** Its screen key. */
    const val KEY = """{"screen":"alarms"}"""

    /** The nudge's alarm id (the core's `NUDGE_ITEM`). */
    const val NUDGE = "overdue-nudge"

    /** The alarms of the core's model, or null while it's loading (or not the alarms screen). */
    fun parse(json: JSONObject): List<Alarm>? {
        if (json.optString("screen") != "alarms") return null
        return reminders(json) + nudges(json)
    }

    /** The overdue nudges (`nudges`): an alarm each, by its wall clock, its day its occurrence. */
    // @feature:reminders.overdue-digest
    private fun nudges(json: JSONObject): List<Alarm> {
        val list = json.optJSONArray("nudges") ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { n ->
            val titles = n.optJSONArray("titles")
            val routines = n.optJSONArray("routines")
            Alarm(
                id = NUDGE,
                fixedAt = n.getLong("at"),
                local = n.optString("local").ifEmpty { null },
                source = "nudge",
                occ = n.optString("date"),
                title = "",
                habit = false,
                list = null,
                inbox = false,
                nudge = Overdue(
                    tasks = n.optInt("tasks"),
                    titles = if (titles == null) emptyList() else List(titles.length()) { titles.optString(it) },
                    routines = if (routines == null) emptyList() else List(routines.length()) { i ->
                        routines.getJSONObject(i).let { Behind(it.optString("name"), it.optString("why"), it.optInt("days")) }
                    },
                ),
            )
        }
    }

    private fun reminders(json: JSONObject): List<Alarm> {
        val list = json.optJSONArray("reminders") ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { r ->
            val s = r.optJSONObject("subject")
            val source = r.optString("source")
            Alarm(
                id = r.getString("id"),
                fixedAt = r.getDouble("at").toLong(),
                local = r.optString("local").takeIf { !r.isNull("local") && it.isNotEmpty() },
                source = source,
                occ = r.optString("occ"),
                title = s?.optString("title").orEmpty(),
                // A streak's reminder is of a routine too (the core names it without a subject when the view lacks it).
                habit = s?.optBoolean("habit") ?: (source == "habit" || source == "streak"),
                list = s?.takeIf { !it.isNull("listName") }?.optString("listName"),
                inbox = s?.optBoolean("inbox") ?: false,
            )
        }
    }
}
