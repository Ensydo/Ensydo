package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.notes.NoteLink
import com.ensydo.nativeapp.notes.NotesModel
import org.json.JSONArray
import org.json.JSONObject

/**
 * A line of a task's checklist, from the core's task card (crates/ensydo-core/src/screens/task.rs `CheckItem`).
 * [links]: the links in its text, as a title's; null: not read yet (a new task's, which the core doesn't have).
 */
@Immutable
data class CheckLine(val id: String, val text: String, val done: Boolean, val links: List<NoteLink>? = null)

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
            a?.let { List(it.length()) { i -> line(it.getJSONObject(i)) } } ?: emptyList()

        private fun line(l: JSONObject) = CheckLine(
            l.getString("id"),
            l.optString("text"),
            l.optBoolean("done"),
            l.optJSONArray("titleLinks")?.let(NotesModel::parseTitleLinks) ?: emptyList(),
        )
    }
}

/** A new task's notes and checklist once its checklist was switched on or off (the core's `draft_checklist`). */
class DraftChecklist(val body: String, val lines: List<Line>) {
    class Line(val text: String, val done: Boolean)

    companion object {
        fun parse(json: String): DraftChecklist {
            val o = JSONObject(json)
            val a = o.getJSONArray("checklist")
            return DraftChecklist(o.getString("body"), List(a.length()) { i -> a.getJSONObject(i).let { Line(it.getString("text"), it.getBoolean("done")) } })
        }
    }
}
