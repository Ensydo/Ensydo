package com.ensydo.nativeapp.reminders

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.screens.reminders.ReminderNote
import com.ensydo.nativeapp.screens.reminders.RemindersModel
import com.ensydo.shared.Alarms
import org.json.JSONObject

/**
 * One reminder the phone fires itself (the core's alarms screen, `crates/ensydo-core/src/screens/alarms.rs`):
 * a task's start or deadline reminder, a snooze, a routine's time or its streak's last call, a
 * calendar event's.
 */
@Immutable
data class Alarm(
    override val id: String,
    /** When it fires (ms), in the zone the core was given. */
    val fixedAt: Long,
    /** Its wall-clock time ("YYYY-MM-DDTHH:mm") when it's floating (all but a snooze). */
    override val local: String?,
    /** What for: `start`, `deadline`, `snooze`, `habit`, `streak`, `nudge`, `event`. */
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
    /** A calendar event's facts (`source` `event`); null for any other. */
    val event: EventNote? = null,
    /** What its line says it's for; null in a list kept by a version before it. */
    val note: ReminderNote? = null,
    /** The task's time as its wall clock while it's still ahead of the reminder: counted down to. */
    val until: String? = null,
    /** The start of the task's description, for the opened notification ("" none). */
    val notes: String = "",
    /** Without a description, its checklist's progress. */
    val checked: Progress? = null,
    /** A routine's goal for the day in taps, when it's more than one. */
    val goal: Progress? = null,
    /** The list's or the routine's stored colour. */
    val color: String? = null,
    /** The clock its times are shown on (Settings › General): `auto`, `24` or `12`. */
    val timeFormat: String = "auto",
    /** Its task keeps asking until it's done or put off; null for one that comes once. */
    val asked: Asked? = null,
) : Alarms.Due {
    /**
     * A floating one goes by its wall clock in the phone's zone now, which may not be the one the
     * core worked it out in (the zone changed since): reading the time the core gave, not a new one.
     */
    override val at: Long get() = Alarms.instant(local).takeIf { it != 0L } ?: fixedAt
}

/**
 * Where a reminder that keeps asking stands (the core's `alarms::Asked`): it asks for the
 * [times]th time, [first] asked then, asks [now] and again at [next] (`HH:MM`; null: this is the
 * last), [nextIn] ms after this one.
 */
// @feature:reminders.ask-until-done
@Immutable
data class Asked(val times: Int, val first: String, val now: String, val next: String?, val nextIn: Long?)

/** So many [done] of [total] (the core's `alarms::Progress`). */
@Immutable
data class Progress(val done: Int, val total: Int)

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

/**
 * A calendar event's reminder (the core's `alarms::EventAlarm`): the [calendar]'s name, where,
 * and when it [start]s seen from the reminder's day, which the notification words (`eventLine`).
 */
// @feature:calendars.notifications
@Immutable
data class EventNote(val calendar: String, val location: String?, val allDay: Boolean, val start: DateFact)

/** The core's alarms screen as values, in the core's order. */
object AlarmsModel {
    /** Its screen key. */
    const val KEY = """{"screen":"alarms"}"""

    /** The nudge's alarm id (the core's `NUDGE_ITEM`). */
    const val NUDGE = "overdue-nudge"

    /** The alarms of the core's model, or null while it's loading (or not the alarms screen). */
    fun parse(json: JSONObject): List<Alarm>? {
        if (json.optString("screen") != "alarms") return null
        val clock = json.optString("timeFormat", "auto")
        return reminders(json, clock) + nudges(json) + events(json, clock)
    }

    /** Until when each task's and routine's reminders were seen, here or on another device (`seen`). */
    fun seen(json: JSONObject): Map<String, Long> {
        val list = json.optJSONArray("seen") ?: return emptyMap()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.associate { it.getString("id") to it.getLong("at") }
    }

    /** The calendars' event reminders (`events`): no Done or Snooze, a tap opens the app. */
    // @feature:calendars.notifications
    private fun events(json: JSONObject, clock: String): List<Alarm> {
        val list = json.optJSONArray("events") ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { e ->
            val start = e.getJSONObject("start")
            Alarm(
                id = e.getString("id"),
                fixedAt = e.getLong("at"),
                local = e.optString("local").takeIf { !e.isNull("local") && it.isNotEmpty() },
                source = "event",
                occ = e.optString("occ"),
                title = e.optString("title"),
                habit = false,
                list = null,
                inbox = false,
                event = EventNote(
                    calendar = e.optString("calendar"),
                    location = e.optString("location").takeIf { !e.isNull("location") && it.isNotEmpty() },
                    allDay = e.optBoolean("allDay"),
                    start = DateFact(
                        start.getString("date"),
                        start.optString("time").takeIf { !start.isNull("time") && it.isNotEmpty() },
                        start.optInt("days"),
                        start.optString("word", "date"),
                    ),
                ),
                timeFormat = clock,
            )
        }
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

    private fun reminders(json: JSONObject, clock: String): List<Alarm> {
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
                note = r.optJSONObject("note")?.let(RemindersModel::note),
                until = r.optString("until").takeIf { !r.isNull("until") && it.isNotEmpty() },
                notes = if (r.isNull("notes")) "" else r.optString("notes"),
                checked = progress(r.optJSONObject("checked")),
                goal = progress(r.optJSONObject("goal")),
                color = s?.takeIf { !it.isNull("color") }?.optString("color"),
                timeFormat = clock,
                asked = r.optJSONObject("asked")?.let(::asked),
            )
        }
    }

    private fun asked(o: JSONObject) = Asked(
        times = o.optInt("times", 1),
        first = o.optString("first"),
        now = o.optString("now"),
        next = o.optString("next").takeIf { !o.isNull("next") && it.isNotEmpty() },
        nextIn = if (o.isNull("nextIn")) null else o.optDouble("nextIn").toLong(),
    )

    private fun progress(o: JSONObject?): Progress? = o?.let { Progress(it.optInt("done"), it.optInt("total")) }
}
