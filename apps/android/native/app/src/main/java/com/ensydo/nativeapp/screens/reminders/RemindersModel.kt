package com.ensydo.nativeapp.screens.reminders

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/** What a reminder is of (the core's `reminders.rs` `Kind`), the filter's chips. */
enum class ReminderKind(val wire: String) {
    Task("task"),
    Repeat("repeat"),
    Habit("habit"),
    ;

    companion object {
        fun of(wire: String): ReminderKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** When a line says something happens (the core's `When`): a day (null: by its time alone) and a time. */
@Immutable
data class NoteWhen(val day: DateFact?, val time: String?)

/** What a row says a reminder is for (the core's `Note`, `said` and its facts); the screen words it. */
@Immutable
data class ReminderNote(
    /** `source`, `nothing`, `overdue`, `deadline`, `snoozed`, `snoozedAt`, `snoozedWas`, `due`, `at`, `atDay`, `routine`, `routineStreak`, `routineGoal`, `routineOpen`. */
    val said: String,
    val source: String? = null,
    val `when`: NoteWhen? = null,
    val day: DateFact? = null,
    val time: String? = null,
    val count: Double = 0.0,
    val target: Double = 0.0,
)

/** A reminder of the tool (the core's `Reminder`). */
@Immutable
data class ReminderRow(
    val id: String,
    /** When it fires or fired (ms). */
    val at: Long,
    /** `start`, `deadline`, `snooze`, `habit`, `streak`. */
    val source: String,
    /** The occurrence: a task's start date, a routine's day. */
    val occ: String,
    /** Its local day, `YYYY-MM-DD`. */
    val date: String,
    /** Its local time, `HH:MM`. */
    val time: String,
    val kind: ReminderKind,
    /** The task's title or the routine's name; empty: "Untitled". Null: not in the view. */
    val title: String?,
    /** Of a routine. */
    val habit: Boolean,
    /** It has a box that deals with it: a task's, a routine's of today (the core's `checkable`). */
    val checkable: Boolean,
    /** It can be snoozed: a task's (the core's `snoozable`). */
    val snoozable: Boolean,
    /** A task's list's glyph (null for a routine). */
    val mark: ListGlyph?,
    /** The routine's own icon (`lucide:…`, `emoji:…`). */
    val icon: String?,
    /** The list's or the routine's colour. */
    val color: String?,
    /** The task's list is the Inbox. */
    val inbox: Boolean,
    /** The task's list's name ("" for the Inbox); null for a routine. */
    val list: String?,
    val note: ReminderNote,
)

/** A task or routine whose reminders fired and still wait (the core's `Missed`). */
@Immutable
data class MissedReminder(
    val last: ReminderRow,
    /** The occurrences missed, oldest first (`YYYY-MM-DD`). */
    val occs: List<String>,
    /** Seen on some device: no dot. */
    val seen: Boolean,
    /** Fired today: the row says its time, else its weekday. */
    val today: Boolean,
    /** Why it waits, as For you says it (the core's `Why`); null: nothing said. */
    val why: MissedWhy? = null,
)

/** Why a missed one waits (the core's `Why`): "Planned Today", "Deadline Fri", "Routine, open today". */
@Immutable
sealed interface MissedWhy {
    data class Starts(val day: DateFact) : MissedWhy

    data class Deadline(val day: DateFact) : MissedWhy

    data object Routine : MissedWhy
}

/** A day of coming up (the core's `Day`). */
@Immutable
data class ReminderDay(val date: String, val today: Boolean, val reminders: List<ReminderRow>)

/** A chip of the kind filter (the core's `KindChip`). */
@Immutable
data class KindChip(val kind: ReminderKind, val count: Int, val on: Boolean)

/** The Reminders tool (the core's `reminders` screen), in its order. */
@Immutable
data class RemindersModel(
    val missed: List<MissedReminder>,
    /** Not seen, whatever the filter: the bell's number. */
    val unseen: Int,
    val days: List<ReminderDay>,
    /** The filter's chips; empty: no filter shows. */
    val kinds: List<KindChip>,
    /** When a row moves: a tick then. */
    val nextChangeAt: Long?,
) {
    /** A kind is chosen: the empty page says none of this kind. */
    val filtered: Boolean get() = kinds.any { it.on }

    companion object {
        /** Parses the core's model; off the main thread ([RemindersViewModel]). */
        fun parse(json: JSONObject): RemindersModel = RemindersModel(
            missed = missed(json.optJSONArray("missed")),
            unseen = json.optInt("unseen"),
            days = json.objects("days").map { d ->
                ReminderDay(d.getString("date"), d.optBoolean("today"), d.objects("reminders").map(::reminder))
            },
            kinds = json.objects("kinds").mapNotNull { k ->
                ReminderKind.of(k.optString("kind"))?.let { KindChip(it, k.optInt("count"), k.optBoolean("on")) }
            },
            nextChangeAt = if (json.isNull("nextChangeAt")) null else json.optDouble("nextChangeAt").toLong(),
        )

        /** The core's missed reminders (`Missed`), as the Reminders tool and Updates › For you list them. */
        fun missed(a: JSONArray?): List<MissedReminder> =
            (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }.map { m ->
                MissedReminder(
                    last = reminder(m.getJSONObject("last")),
                    occs = m.optJSONArray("occs")?.let { o -> (0 until o.length()).map { o.getString(it) } }.orEmpty(),
                    seen = m.optBoolean("seen"),
                    today = m.optBoolean("today"),
                    why = m.optJSONObject("why")?.let { w ->
                        val day = w.optJSONObject("day")?.let { TaskRow.date(it) }
                        when (w.optString("why")) {
                            "starts" -> day?.let { MissedWhy.Starts(it) }
                            "deadline" -> day?.let { MissedWhy.Deadline(it) }
                            "routine" -> MissedWhy.Routine
                            else -> null
                        }
                    },
                )
            }

        private fun JSONObject.objects(key: String): List<JSONObject> =
            optJSONArray(key)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }

        private fun fact(o: JSONObject?): DateFact? = o?.let { TaskRow.date(it) }

        private fun reminder(r: JSONObject): ReminderRow {
            val s = r.optJSONObject("subject")
            return ReminderRow(
                id = r.getString("id"),
                at = r.getDouble("at").toLong(),
                source = r.optString("source"),
                occ = r.optString("occ"),
                date = r.optString("date"),
                time = r.optString("time"),
                kind = ReminderKind.of(r.optString("kind")) ?: ReminderKind.Task,
                title = s?.optString("title"),
                habit = s?.optBoolean("habit") ?: (r.optString("kind") == "habit"),
                checkable = r.optBoolean("checkable"),
                snoozable = r.optBoolean("snoozable"),
                mark = r.optJSONObject("mark")?.let(::listGlyph),
                icon = s?.text("icon"),
                color = s?.text("color"),
                inbox = s?.optBoolean("inbox") ?: false,
                list = s?.takeIf { !it.isNull("listName") && it.has("listName") }?.optString("listName"),
                note = note(r.optJSONObject("note") ?: JSONObject()),
            )
        }

        /** What a reminder is for (the core's `Note`); a notification's too ([com.ensydo.nativeapp.reminders.AlarmsModel]). */
        internal fun note(n: JSONObject) = ReminderNote(
            said = n.optString("said", "nothing"),
            source = n.text("source"),
            `when` = n.optJSONObject("when")?.let { NoteWhen(fact(it.optJSONObject("day")), it.text("time")) },
            day = fact(n.optJSONObject("day")),
            time = n.text("time"),
            count = n.optDouble("count", 0.0),
            target = n.optDouble("target", 0.0),
        )
    }
}

/** The kinds as the core's key takes them (`{"screen":"reminders","kinds":[…]}`): none, all. */
internal fun remindersKey(kinds: Set<ReminderKind>): String {
    val key = JSONObject().put("screen", "reminders")
    if (kinds.isNotEmpty()) key.put("kinds", JSONArray(ReminderKind.entries.filter { it in kinds }.map { it.wire }))
    return key.toString()
}
