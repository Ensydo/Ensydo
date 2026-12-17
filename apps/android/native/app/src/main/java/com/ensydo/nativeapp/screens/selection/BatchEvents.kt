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

    /** Assign: to member [assignee], or unassigns them (null). */
    fun assign(screens: ScreenSource, ids: List<String>, assignee: String?) =
        send(screens, "assign", ids) { it.put("assignee", assignee ?: JSONObject.NULL) }
}
