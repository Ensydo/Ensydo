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
) : Alarms.Due {
    /**
     * A floating one goes by its wall clock in the phone's zone now, which may not be the one the
     * core worked it out in (the zone changed since): reading the time the core gave, not a new one.
     */
    override val at: Long get() = Alarms.instant(local).takeIf { it != 0L } ?: fixedAt
}

/** The core's alarms screen as values, in the core's order. */
object AlarmsModel {
    /** Its screen key. */
    const val KEY = """{"screen":"alarms"}"""

    /** The alarms of the core's model, or null while it's loading (or not the alarms screen). */
    fun parse(json: JSONObject): List<Alarm>? {
        if (json.optString("screen") != "alarms") return null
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
