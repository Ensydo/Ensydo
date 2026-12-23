package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a new task's card holds besides its title: its notes and checklist (the web's
 * NewTaskDraft), and what was picked on it by hand ([picks], the core's JSON from
 * [com.ensydo.nativeapp.ui.DraftPicks]), added with it by the core's add
 * (crates/ensydo-core/src/features/add.rs `Draft`).
 */
@Immutable
data class NewTaskDraft(
    val body: String,
    val checklistMode: Boolean,
    val checklist: List<DraftLine>,
    val picks: String = "{}",
    /** How many files are attached once it's added ([DraftFiles]). */
    val files: Int = 0,
    /** Its title when it has none but something else is written ("Unnamed task"; the core decides). */
    val unnamed: String = "",
) {
    /** Something is written besides a title (the web's `filled`): the card doesn't close without adding it. */
    val filled: Boolean get() = body.isNotBlank() || files > 0 || checklistMode && checklist.any { it.text.isNotBlank() }

    /** The core's `Draft`. */
    fun json(): JSONObject = JSONObject()
        .put("body", body)
        .put("checklistMode", checklistMode)
        .put("checklist", JSONArray().apply { checklist.forEach { put(JSONObject().put("text", it.text).put("done", it.done)) } })
        .put("picks", JSONObject(picks))
        .put("files", files)
        .put("unnamed", unnamed)
}

/** A line of a new task's checklist, before it's added. */
@Immutable
data class DraftLine(val id: String, val text: String, val done: Boolean = false)
