package com.ensydo.nativeapp.screens.selection

import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONArray
import org.json.JSONObject

/**
 * The core's batch events for tasks [ids] (`{"feature":"batch"}`): the bulk bar sends them for the
 * selection, a task's card for its one task.
 */
object BatchEvents {
    /** Sends [event] for [ids], with [more] fields. */
    fun send(screens: ScreenSource, event: String, ids: List<String>, more: (JSONObject) -> JSONObject = { it }) {
        if (ids.isEmpty()) return
        val at = System.currentTimeMillis()
        screens.send { more(JSONObject().put("feature", "batch").put("event", event).put("now", at).put("ids", JSONArray(ids))) }
    }

    /** Tag: adds [tag] to those without it, or ([add] false) removes it from all. */
    fun tag(screens: ScreenSource, ids: List<String>, tag: String, add: Boolean) =
        send(screens, "tag", ids) { it.put("tag", tag).put("add", add) }

    /** Priority: 0 (none) to 3 (high). */
    fun priority(screens: ScreenSource, ids: List<String>, priority: Int) =
        send(screens, "priority", ids) { it.put("priority", priority) }

    /** Turn into: open tasks into notes ([note]) or notes into tasks (the native app shows no notebooks). */
    fun convert(screens: ScreenSource, ids: List<String>, note: Boolean) =
        send(screens, "kind", ids) { it.put("kind", if (note) "note" else "task") }

    /** Duplicate: copies each with its subtasks right below it, one Undo for all. */
    fun duplicate(screens: ScreenSource, ids: List<String>) = send(screens, "duplicate", ids)
    /** Make it a task (`unnest`): subtasks become tasks of their own, where the core puts them. */
    fun unnest(screens: ScreenSource, ids: List<String>) = send(screens, "unnest", ids)

    /** Make it a routine (the guide's offer): task [id] becomes one, due as often as it repeats; one Undo. */
    fun toRoutine(screens: ScreenSource, id: String) {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "batch").put("event", "toRoutine").put("now", at).put("id", id) }
    }

    /** Assign: to member [assignee], or unassigns them (null). */
    fun assign(screens: ScreenSource, ids: List<String>, assignee: String?) =
        send(screens, "assign", ids) { it.put("assignee", assignee ?: JSONObject.NULL) }
}
