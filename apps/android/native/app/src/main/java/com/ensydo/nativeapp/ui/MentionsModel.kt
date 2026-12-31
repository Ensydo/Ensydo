package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** A task or note that links to the one asked about. */
@Immutable
data class Mention(val id: String, val title: String, val note: Boolean, val done: Boolean, val listName: String)

/** What links to a task (the core's `mentions` screen, screens/mentions.rs), in its order. */
@Immutable
data class MentionsModel(val tasks: List<Mention>) {
    companion object {
        fun key(task: String): String = JSONObject().put("screen", "mentions").put("task", task).toString()

        fun parse(json: JSONObject): MentionsModel {
            val tasks = json.getJSONArray("tasks")
            return MentionsModel(
                List(tasks.length()) { i ->
                    val t = tasks.getJSONObject(i)
                    Mention(t.getString("id"), t.getString("title"), t.getBoolean("note"), t.getBoolean("done"), t.getString("listName"))
                },
            )
        }
    }
}
