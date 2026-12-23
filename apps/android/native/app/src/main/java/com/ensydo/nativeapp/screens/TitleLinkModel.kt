package com.ensydo.nativeapp.screens

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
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

/** What a screen's rows only name, as the core says it once for all of them: the [tasks] their titles link to, by code, and the [people] they're assigned to, by id, with the lists each of them is known to have left ([gone]). */
@Immutable
data class RowRefs(
    val tasks: Map<String, LinkedTask> = emptyMap(),
    val people: Map<String, CardAssignee> = emptyMap(),
    val gone: Map<String, Set<String>> = emptyMap(),
) {
    /** Who a task in [list] assigned to [id] shows: nobody once they've left the list. */
    fun who(list: String?, id: String): CardAssignee? = people[id].takeUnless { list != null && list in gone[id].orEmpty() }

    companion object {
        val None = RowRefs()

        /** Reads [screen]'s, pictures decoded: call it off the main thread. */
        fun of(screen: JSONObject) = RowRefs(linkedTasks(screen), rowPeople(screen), rowGone(screen))
    }
}

/** Who a screen's rows are assigned to (the core's `rowPeople`), by id. */
private fun rowPeople(screen: JSONObject): Map<String, CardAssignee> {
    val o = screen.optJSONObject("rowPeople") ?: return emptyMap()
    return o.keys().asSequence().associateWith { CardAssignee.parse(o.getJSONObject(it)) }
}

/** The lists the rows' people have left (the core's `rowGone`), by person. */
private fun rowGone(screen: JSONObject): Map<String, Set<String>> {
    val o = screen.optJSONObject("rowGone") ?: return emptyMap()
    return o.keys().asSequence().associateWith { id -> o.getJSONArray(id).let { a -> (0 until a.length()).map(a::getString).toSet() } }
}

/** The tasks a screen's titles link to (the core's `linkedTasks`), by code. */
private fun linkedTasks(screen: JSONObject): Map<String, LinkedTask> {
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
