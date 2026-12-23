package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** One of Quick edit's options: its id (what the core's batch `quick` takes), a section's or list's name, and whether the task has it already. */
@Immutable
data class QuickOption(val id: String, val name: String?, val current: Boolean)

/** A group of options: `when`, `priority`, `section` or `move` ([kind]), which names it. */
@Immutable
data class QuickGroup(val kind: String, val options: List<QuickOption>)

/**
 * Quick edit of the dragged task (the core's `{"screen":"quickEdit"}`, `crates/ensydo-core/src/screens/quick_edit.rs`;
 * the web's `QuickEdit.svelte`): When, Priority, then the list's sections or the lists to move
 * it to, in the core's order.
 */
@Immutable
data class QuickEditModel(val groups: List<QuickGroup>) {
    companion object {
        fun key(id: String): String = JSONObject().put("screen", "quickEdit").put("id", id).toString()

        /** The core's model. Call it off the main thread. */
        fun parse(o: JSONObject): QuickEditModel {
            val groups = o.optJSONArray("groups")
            return QuickEditModel(
                groups = if (groups == null) emptyList() else List(groups.length()) { i ->
                    val g = groups.getJSONObject(i)
                    val options = g.optJSONArray("options")
                    QuickGroup(
                        kind = g.getString("kind"),
                        options = if (options == null) emptyList() else List(options.length()) { j ->
                            val p = options.getJSONObject(j)
                            QuickOption(p.getString("id"), if (p.isNull("name")) null else p.optString("name"), p.optBoolean("current"))
                        },
                    )
                },
            )
        }
    }
}
