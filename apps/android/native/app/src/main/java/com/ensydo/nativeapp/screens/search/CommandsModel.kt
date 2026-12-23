package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * One of the core's commands (`screens/commands.rs` `Command`), as it says them: which, and what
 * a task's sends. [words] are message names (the more words it's found by).
 */
@Immutable
sealed interface CoreCommand {
    val words: List<String> get() = emptyList()

    data class Complete(val done: Boolean, override val words: List<String>) : CoreCommand
    data class WontDo(override val words: List<String>) : CoreCommand

    /** [day]: `today`, `tomorrow`, `nextWeek`, `none`; [start]: the batch's `start` as JSON text (`null` for none). */
    data class Date(val day: String, val start: String) : CoreCommand
    data class Duplicate(override val words: List<String>) : CoreCommand
    data class Priority(val level: Int) : CoreCommand
    data class Move(val listId: String, val name: String, override val words: List<String>) : CoreCommand
    data object NewTask : CoreCommand
    data class Go(val place: String, val listId: String?) : CoreCommand
    data object Settings : CoreCommand
}

/** The core's `commands` screen: the open task's commands, then the app's, in its order. */
@Immutable
data class CommandsModel(val commands: List<CoreCommand>) {
    companion object {
        /** The core's key for the commands with task [task] open (null: none). */
        fun key(task: String?): String = JSONObject().put("screen", "commands").apply { if (task != null) put("task", task) }.toString()

        /** The core's model (camelCase JSON); an unknown kind is left out. Off the main thread. */
        fun parse(json: JSONObject): CommandsModel {
            val all = json.optJSONArray("commands") ?: JSONArray()
            return CommandsModel(
                (0 until all.length()).mapNotNull { i ->
                    val c = all.getJSONObject(i)
                    val words = c.optJSONArray("words")?.let { w -> List(w.length()) { w.getString(it) } }.orEmpty()
                    when (c.optString("kind")) {
                        "complete" -> CoreCommand.Complete(c.optBoolean("done"), words)
                        "wontDo" -> CoreCommand.WontDo(words)
                        "date" -> CoreCommand.Date(c.getString("day"), if (c.isNull("start")) "null" else c.get("start").toString())
                        "duplicate" -> CoreCommand.Duplicate(words)
                        "priority" -> CoreCommand.Priority(c.getInt("level"))
                        "move" -> CoreCommand.Move(c.getString("listId"), c.optString("name"), words)
                        "newTask" -> CoreCommand.NewTask
                        "go" -> CoreCommand.Go(c.getString("place"), if (c.isNull("listId")) null else c.optString("listId").ifEmpty { null })
                        "settings" -> CoreCommand.Settings
                        else -> null
                    }
                },
            )
        }
    }
}
