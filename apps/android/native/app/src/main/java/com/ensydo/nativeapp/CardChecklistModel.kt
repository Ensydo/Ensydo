package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** A line of a task's checklist, from the core's task card (crates/ensydo-core/src/screens/task.rs `CheckItem`). */
@Immutable
data class CheckLine(val id: String, val text: String, val done: Boolean)

/**
 * A task's checklist as its card shows it (the core's `TaskCard`): its open lines and its done
 * ones, each in the core's order, whether the checklist is on (`checklistMode`), how many lines
 * are done of all, and whether the task can have one at all (a note can't).
 */
@Immutable
data class CardChecklist(
    val open: List<CheckLine> = emptyList(),
    val done: List<CheckLine> = emptyList(),
    val on: Boolean = false,
    val progress: Progress? = null,
    val allowed: Boolean = false,
) {
    companion object {
        /** The core's task card's `checklist`, `checklistDone`, `checklistMode`, `checklistProgress` and `checklistAllowed`. */
        fun parse(json: JSONObject) = CardChecklist(
            lines(json.optJSONArray("checklist")),
            lines(json.optJSONArray("checklistDone")),
            json.optBoolean("checklistMode"),
            json.optJSONObject("checklistProgress")?.let { Progress(it.optInt("done"), it.optInt("total")) },
            json.optBoolean("checklistAllowed"),
        )

        private fun lines(a: JSONArray?) =
            a?.let { List(it.length()) { i -> it.getJSONObject(i).let { l -> CheckLine(l.getString("id"), l.optString("text"), l.optBoolean("done")) } } }
                ?: emptyList()
    }
}
