package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * A routine's row beside tasks (the core's `RoutineRow`, crates/ensydo-core/src/screens/routines.rs;
 * the web's `ListHabitRow.svelte`): a list's routines above its tasks, and Today's due ones.
 * Facts only: the words are the row's, from the app's strings.
 */
@Immutable
data class ListRoutine(
    val id: String,
    /** Empty: "Untitled". */
    val name: String,
    val icon: String?,
    val color: String?,
    /** `build`, `avoid` or `chore`. */
    val kind: String,
    val done: Boolean,
    /** How far today got (0–1): the check's fill. */
    val fraction: Double,
    /** "2/3", "12 / 20 pages"; null when the check says it all. */
    val progress: Progress?,
    val listId: String?,
    /** Its list's name: Today's rows only. */
    val listName: String?,
    /** Together, in a list: who checked in today, the user too (user ids). */
    val checkedBy: List<String>,
    /** The user takes part: the check and the progress show. */
    val takesPart: Boolean,
    /** Join shows (an Each-of-us routine the user isn't in). */
    val join: Boolean,
    /** Today is skipped (the swipe then says Don't skip today). */
    val skipped: Boolean = false,
    /** A check-in adds one more rather than finishing the day (the swipe says One more, else Mark as done). */
    val more: Boolean = false,
) {
    companion object {
        fun parse(o: JSONObject): ListRoutine = ListRoutine(
            id = o.getString("id"),
            name = o.optString("name"),
            icon = if (o.isNull("icon")) null else o.getString("icon"),
            color = if (o.isNull("color")) null else o.getString("color"),
            kind = o.optString("kind", "build"),
            done = o.optBoolean("done"),
            skipped = o.optBoolean("skipped"),
            fraction = o.optDouble("fraction", 0.0),
            progress = o.optJSONObject("progress")?.let(::progress),
            more = o.optBoolean("more"),
            listId = if (o.isNull("listId")) null else o.getString("listId"),
            listName = if (o.isNull("listName")) null else o.getString("listName"),
            checkedBy = o.optJSONArray("checkedBy").let { a -> if (a == null) emptyList() else List(a.length()) { a.getString(it) } },
            takesPart = o.optBoolean("takesPart", true),
            join = o.optBoolean("join"),
        )

        /** A screen's `routines`, in the core's order. */
        fun parseAll(a: JSONArray?): List<ListRoutine> = if (a == null) emptyList() else List(a.length()) { parse(a.getJSONObject(it)) }
    }
}
