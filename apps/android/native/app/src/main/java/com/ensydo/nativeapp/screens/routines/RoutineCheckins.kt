package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/*
 * Checking a routine in (crates/docs/core-pattern.md, "Checking a routine in"): a tap sends the
 * core `{"feature":"routine","event":"checkin",…}` with what was tapped; the core works out the
 * day's new count, writes it, and says how it ended: a toast with its Undo, or a sheet to ask
 * first. The sheets show the core's `{"screen":"routineDay",…}`. Nothing here counts.
 */

/**
 * What was tapped (the core's `routine::Tap`), as a builder of its JSON: [checkin] runs it in
 * `send { … }`, on the core's thread, so a tap builds and parses nothing on the main thread.
 */
typealias Tap = () -> JSONObject

/** The taps there are. */
object Taps {
    private fun tap(name: String): Tap = { JSONObject().put("tap", name) }

    /** Today's ring. */
    fun ring() = tap("ring")

    /** A day of the table. */
    fun tableDay() = tap("tableDay")

    /** A day of the details' month: it cycles, or the core asks for its Add sheet. */
    fun day() = tap("day")

    /** "Log a slip", asked first. */
    fun slip() = tap("slip")

    /** "Who did it?" on someone else's turn: [member], or null for the user. */
    fun who(member: String?): Tap = { JSONObject().put("tap", "who").put("member", member ?: JSONObject.NULL) }

    /** The Add sheet's minus, plus and +n: the day's amount moved by [by]. */
    fun by(by: Double): Tap = { JSONObject().put("tap", "by").put("by", by) }

    /** The Add sheet's amount typed in. */
    fun set(count: Double): Tap = { JSONObject().put("tap", "set").put("count", count) }

    /** The Add sheet's "All". */
    fun all() = tap("all")

    /** The details' minus. */
    fun less() = tap("less")

    /** The details' Skip today. */
    fun skip() = tap("skip")

    /** The Add sheet's Skip this day. */
    fun skipDay() = tap("skipDay")

    /** "Who did it?" after "Done by you": whom the check-in is credited to. */
    fun credit(member: String): Tap = { JSONObject().put("tap", "credit").put("member", member) }

    /** A toast's Undo: the day as it was, as the toast gave it. */
    fun undo(change: String): Tap = { JSONObject().put("tap", "undo").put("change", JSONObject(change)) }

    /** The event for a tap on routine [id]'s [date], at [now] (the tap's time). */
    fun event(id: String, date: String, now: Long, tap: Tap): JSONObject = JSONObject()
        .put("feature", "routine")
        .put("event", "checkin")
        .put("id", id)
        .put("date", date)
        .put("now", now)
        .put("tap", tap())
}

/** Sends a tap on routine [id]'s [date] to the core, timed now. */
fun ScreenSource.checkin(id: String, date: String, tap: Tap) {
    val now = System.currentTimeMillis()
    send { Taps.event(id, date, now, tap) }
}

/** A routine's day while its sheet is open: the core's `{"screen":"routineDay","id":…,"date":…}`. */
class RoutineDayViewModel(screens: ScreenSource, id: String, date: String) : ScreenViewModel<RoutineDayModel>(screens, key(id, date)) {
    override fun parse(json: JSONObject) = RoutineDayModel.parse(json)

    companion object {
        fun key(id: String, date: String): String = JSONObject().put("screen", "routineDay").put("id", id).put("date", date).toString()
    }
}

/** What the details' ⋯ menu changes (the core's `routine::Set`), and its toast's Undo. */
@Immutable
sealed interface RoutineSet {
    /** Archive (true), Restore and the Undo (false). */
    data class Archived(val archived: Boolean) : RoutineSet

    /** Delete (true), and the Undo (false). */
    data class Deleted(val deleted: Boolean) : RoutineSet

    companion object {
        /** The core's JSON (`{"set":"archived","archived":true}`). */
        fun json(set: RoutineSet): JSONObject = when (set) {
            is Archived -> JSONObject().put("set", "archived").put("archived", set.archived)
            is Deleted -> JSONObject().put("set", "deleted").put("deleted", set.deleted)
        }

        /** Parsed from the core's JSON; null for one it doesn't know. */
        fun parse(o: JSONObject): RoutineSet? = when (o.optString("set")) {
            "archived" -> Archived(o.getBoolean("archived"))
            "deleted" -> Deleted(o.getBoolean("deleted"))
            else -> null
        }
    }
}

/** Sends routine [id]'s [description], typed over [was], to the core, timed now: it's written after the check-ins before it. */
fun ScreenSource.describeRoutine(id: String, description: String, was: String) {
    val now = System.currentTimeMillis()
    send { JSONObject().put("feature", "routine").put("event", "describe").put("id", id).put("description", description).put("was", was).put("now", now) }
}

/** Sends routine [id]'s [set] to the core, timed now: it's written after the check-ins before it. */
fun ScreenSource.setRoutine(id: String, set: RoutineSet) {
    val now = System.currentTimeMillis()
    send { JSONObject().put("feature", "routine").put("event", "set").put("id", id).put("now", now).put("set", RoutineSet.json(set)) }
}

/**
 * Files routine [id] in [category] (null: out of its own, under No category or, shared with the
 * user, Shared with me), last there (the core's `routine::Event::File`).
 */
// @feature:habits.watch @feature:habits.categories
fun ScreenSource.fileRoutine(id: String, category: String?) {
    val now = System.currentTimeMillis()
    send { JSONObject().put("feature", "routine").put("event", "file").put("id", id).put("category", category ?: JSONObject.NULL).put("now", now) }
}

/** Leaves routine [id]'s list: Stop watching, or Leave routine (the core's `routine::Event::Leave`). */
// @feature:habits.watch
fun ScreenSource.leaveRoutine(id: String) {
    val now = System.currentTimeMillis()
    send { JSONObject().put("feature", "routine").put("event", "leave").put("id", id).put("now", now) }
}
