package com.ensydo.nativeapp.screens

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.notes.LinkedTask
import org.json.JSONObject

/**
 * A link in a task's title, as the core finds it (`markdown/links.rs` `title_links`, the web's
 * `titleParts`): where it is written ([from] to [to], UTF-16), its [text] (a Markdown link's
 * label), and for a link to one of the server's tasks its [task] code, whether its text is just
 * its address ([bare]: the chip shows the task's title) and the task ([linked], none when this
 * device doesn't have it).
 */
@Immutable
data class TitleLink(
    val from: Int,
    val to: Int,
    val text: String,
    val task: String? = null,
    val bare: Boolean = false,
    val linked: LinkedTask? = null,
)

/** The tasks a screen's titles link to (the core's `linkedTasks`), by code. */
fun linkedTasks(screen: JSONObject): Map<String, LinkedTask> {
    val a = screen.optJSONArray("linkedTasks") ?: return emptyMap()
    return (0 until a.length()).associate { i ->
        val t = a.getJSONObject(i)
        val code = t.getString("code")
        code to LinkedTask(code, t.getString("id"), t.getString("title"), t.getBoolean("done"), t.optString("listId").ifEmpty { null })
    }
}

/** A row's title links (the core's `titleLinks`), with their tasks from [linked]. */
fun titleLinks(row: JSONObject, linked: Map<String, LinkedTask>): List<TitleLink> {
    val a = row.optJSONArray("titleLinks") ?: return emptyList()
    return (0 until a.length()).map { i ->
        val l = a.getJSONObject(i)
        val task = l.optString("task").ifEmpty { null }
        TitleLink(l.getInt("from"), l.getInt("to"), l.getString("text"), task, l.optBoolean("bare"), task?.let { linked[it] })
    }
}
