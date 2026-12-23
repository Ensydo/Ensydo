package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/*
 * What checking a routine in shows (RoutineCheckins.kt sends the taps): how a check-in ended
 * (the core's `{"call":"checkin",…}`) and the day its sheets show (`{"screen":"routineDay",…}`),
 * parsed off the main thread.
 */

/** Which sheet a day of a routine shows. */
enum class DaySheet { Add, Slip, Who, Change }

/** A routine's day with a sheet open. */
@Immutable
data class DayAsk(val id: String, val date: String, val sheet: DaySheet)

/** How a check-in ended, for the screen: a sheet to open, or a toast. */
@Immutable
sealed interface CheckinEnd {
    /** Open [ask]. */
    data class Ask(val ask: DayAsk) : CheckinEnd

    /** "Done by you" (with Change) or "Slip logged": [undo] is the day as it was, the core's JSON. */
    data class Toast(val id: String, val date: String, val slip: Boolean, val undo: String) : CheckinEnd

    /** A routine's write failed: "Your last change wasn't saved." */
    data object Failed : CheckinEnd

    /**
     * A routine's write that can't be saved right now (the core's error `not_known`, on any routine
     * call: whose list the routine is in isn't known yet, while the stored lists can't be read;
     * nothing was written): "Can't save this right now. Try again in a moment."
     */
    data object NotYet : CheckinEnd

    /** Leave or Stop watching failed (offline, or the server refused): "That didn't work. Check your connection and try again." (`confirmLeave`). */
    data object LeaveFailed : CheckinEnd

    /** ""Read" archived" or ""Read" deleted" ([set]), its Undo sending [undo]. */
    data class Set(val id: String, val name: String, val set: RoutineSet, val undo: RoutineSet) : CheckinEnd

    /**
     * Routine [id] moved: it's [moved] now (its details open that one). [toast]: ""Read" moved to
     * Home" ([listName]), or with no list ""Read" is only yours again"; a mode's change shows none.
     */
    data class Moved(val id: String, val moved: String, val name: String, val listName: String?, val toast: Boolean) : CheckinEnd

    /**
     * Routine [id] was left ([watched]: "You stopped watching Read", else "You left Read"): its
     * details close (`list-actions.svelte.ts` `confirmLeave`).
     */
    data class Left(val id: String, val name: String, val watched: Boolean) : CheckinEnd

    /** Category [id] was added: its heading opens its name to type. */
    data class CategoryAdded(val id: String) : CheckinEnd

    /** "Category deleted; its routines stay", its Undo sending [undo]. */
    data class CategoryDeleted(val undo: CategoryAct) : CheckinEnd

    companion object {
        /** The core's error on a routine write refused while whose list it's in isn't known (`routine.rs` `UNKNOWN`). */
        private const val NOT_KNOWN = "not_known"

        /**
         * The core's `{"call":"checkin","id","date","outcome":…}` or `{"call":"routineSet","id","set","name","undo"?}`, `{"call":"routineMoved",…}`, `{"call":"routineLeft",…}`
         * (with `"error"` when it failed: the shell adds the call's error); null when there's nothing to show.
         */
        fun parse(call: String): CheckinEnd? = try {
            val c = JSONObject(call)
            if (c.has("error")) {
                return when {
                    c.optString("error") == NOT_KNOWN -> NotYet
                    c.optString("call") == "routineLeft" -> LeaveFailed
                    else -> Failed
                }
            }
            if (c.optString("call") == "routineSet") return set(c)
            if (c.optString("call") == "routineCategory") return category(c)
            // Leave's or Stop watching's end (one that wasn't left: nothing to say).
            if (c.optString("call") == "routineLeft") {
                return if (c.optBoolean("left")) Left(c.getString("id"), c.optString("name"), c.optBoolean("watched")) else null
            }
            if (c.optString("call") == "routineMoved") {
                val listName = if (c.isNull("listName")) null else c.getString("listName")
                return Moved(c.getString("id"), c.getString("moved"), c.optString("name"), listName, c.optBoolean("toast"))
            }
            // The editor's Save: nothing to show when it's written.
            if (c.optString("call") == "routineSaved") return null
            val id = c.getString("id")
            val date = c.getString("date")
            val o = c.optJSONObject("outcome")
            when (o?.optString("outcome")) {
                "asked" -> {
                    val sheet = when (o.getJSONObject("ask").getString("ask")) {
                        "slip" -> DaySheet.Slip
                        "who" -> DaySheet.Who
                        else -> DaySheet.Add
                    }
                    Ask(DayAsk(id, date, sheet))
                }
                "written" -> o.optJSONObject("toast")?.let {
                    Toast(id, date, it.getString("kind") == "slipLogged", it.getJSONObject("undo").toString())
                }
                else -> null
            }
        } catch (e: JSONException) {
            null
        }

        /** A category's write: Add's new id, Delete's toast; nothing for the rest. */
        private fun category(c: JSONObject): CheckinEnd? {
            c.optJSONObject("undo")?.let(CategoryAct::parse)?.let { return CategoryDeleted(it) }
            val act = c.optJSONObject("act")?.let(CategoryAct::parse)
            return if (act is CategoryAct.Add && !c.isNull("id")) CategoryAdded(c.getString("id")) else null
        }

        /** A ⋯ menu's write: its toast when it has an Undo. */
        private fun set(c: JSONObject): CheckinEnd? = try {
            val set = RoutineSet.parse(c.getJSONObject("set"))
            val undo = c.optJSONObject("undo")?.let(RoutineSet::parse)
            if (set == null || undo == null) null else Set(c.getString("id"), c.optString("name"), set, undo)
        } catch (e: JSONException) {
            null
        }
    }
}

/** Someone of a routine's list (the core's `routine_day::Person`). */
@Immutable
data class DayPerson(val id: String, val name: String, val you: Boolean, val avatar: PersonAvatar)

/** The circle next to a person: their picture (a `data:` URL), else up to two letters on their colour. */
@Immutable
data class PersonAvatar(val picture: String?, val color: String, val letters: String)

/** A routine's day (the core's `RoutineDay`): what its sheets show. */
@Immutable
data class RoutineDayModel(
    val id: String,
    val name: String,
    val date: String,
    /** Days from today (0 today, -1 yesterday). */
    val days: Long,
    val thisYear: Boolean,
    val kind: String,
    val unit: String,
    val amount: Double,
    val need: Double,
    val step: Double,
    /** The +n buttons (an amount's). */
    val steps: List<Double>,
    /** The amount can be typed in. */
    val field: Boolean,
    /** "Skip this day" is offered. */
    val canSkipDay: Boolean,
    /** "All" is offered. */
    val canAll: Boolean,
    val less: Boolean,
    val more: Boolean,
    val all: Boolean,
    val skipped: Boolean,
    val watching: Boolean,
    /** The run a slip ends; null: none. */
    val slipEnds: Double?,
    /** Whose turn it is, and who's next once it's ticked off for them. */
    val turn: DayPerson?,
    val next: DayPerson?,
    val people: List<DayPerson>,
    val credited: String,
) {
    companion object {
        fun parse(json: JSONObject): RoutineDayModel {
            val who = json.optJSONObject("who")
            return RoutineDayModel(
                id = json.getString("id"),
                name = json.getString("name"),
                date = json.getString("date"),
                days = json.getLong("days"),
                thisYear = json.optBoolean("thisYear", true),
                kind = json.getString("kind"),
                unit = json.getString("unit"),
                amount = json.getDouble("amount"),
                need = json.getDouble("need"),
                step = json.getDouble("step"),
                steps = json.optJSONArray("steps").doubles(),
                field = json.optBoolean("field"),
                canSkipDay = json.optBoolean("canSkipDay"),
                canAll = json.optBoolean("canAll"),
                less = json.optBoolean("less"),
                more = json.optBoolean("more"),
                all = json.optBoolean("all"),
                skipped = json.optBoolean("skipped"),
                watching = json.optBoolean("watching"),
                slipEnds = if (json.isNull("slipEnds")) null else json.getDouble("slipEnds"),
                turn = who?.getJSONObject("turn")?.let(::person),
                next = who?.optJSONObject("next")?.let(::person),
                people = (json.optJSONArray("people") ?: JSONArray()).let { a -> List(a.length()) { person(a.getJSONObject(it)) } },
                credited = json.optString("credited"),
            )
        }

        /** A person (the core's `routine_day::Person`); also the routine editor's Who. */
        internal fun person(p: JSONObject): DayPerson {
            val a = p.getJSONObject("avatar")
            return DayPerson(
                id = p.getString("id"),
                name = p.getString("name"),
                you = p.optBoolean("you"),
                avatar = PersonAvatar(Pictures.decode(if (a.isNull("picture")) null else a.getString("picture")), a.getString("color"), a.optString("letters")),
            )
        }

        private fun JSONArray?.doubles(): List<Double> = if (this == null) emptyList() else List(length()) { getDouble(it) }
    }
}
