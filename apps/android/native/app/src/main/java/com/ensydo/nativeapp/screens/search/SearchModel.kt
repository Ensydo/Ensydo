package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import org.json.JSONArray
import org.json.JSONObject

/** Where the words are in a text: `[start, end)` in UTF-16 code units, as Kotlin strings count. */
@Immutable
data class Mark(val start: Int, val end: Int)

/** Where a word was found besides the title (the core's `HitSource`). */
@Immutable
sealed interface Source {
    data object Body : Source

    data class Checklist(val done: Boolean) : Source

    data class Comment(val author: String, val at: String) : Source

    data class File(val name: String) : Source

    data object Tag : Source
}

/** The line under a found task: a bit of text around the first word, the words marked. */
@Immutable
data class Context(val source: Source, val text: String, val marks: List<Mark>)

/** A found task (the core's `TaskHit`). */
@Immutable
data class Hit(val task: TaskRow, val marks: List<Mark>, val context: Context?, val more: Int)

/** A found list; [section] is the section whose name matched when the list's didn't. */
@Immutable
data class ListHit(val id: String, val name: String, val section: String?)

/**
 * What search shows for [query] (crates/ensydo-core `screens/search.rs` `SearchResults`): with
 * nothing typed ([recent]), the recently changed tasks and the first tags; typed, the found
 * tasks, lists and tags. In the core's order; nothing here sorts or filters.
 */
@Immutable
data class SearchModel(
    val query: String,
    val tasks: List<Hit>,
    val hiddenTasks: Int,
    val lists: List<ListHit>,
    val tags: List<String>,
    val hiddenTags: Int,
    val recent: Boolean,
) {
    /** Typed, and nothing found. */
    val none get() = !recent && tasks.isEmpty() && lists.isEmpty() && tags.isEmpty()

    companion object {
        fun parse(json: JSONObject): SearchModel = SearchModel(
            query = json.getString("query"),
            tasks = json.getJSONArray("tasks").objects().map(::hit),
            hiddenTasks = json.optInt("hiddenTasks"),
            lists = json.getJSONArray("lists").objects().map { l ->
                ListHit(l.getString("id"), l.getString("name"), l.optStringOrNull("section"))
            },
            tags = json.getJSONArray("tags").let { a -> List(a.length()) { a.getString(it) } },
            hiddenTags = json.optInt("hiddenTags"),
            recent = json.getBoolean("recent"),
        )

        private fun hit(h: JSONObject): Hit {
            val row = h.getJSONObject("row")
            return Hit(
                task = TaskRow.parse(row),
                marks = marks(h.getJSONArray("title")),
                context = h.optJSONObject("context")?.let { c ->
                    Context(source(c.getJSONObject("source")), c.getString("text"), marks(c.getJSONArray("ranges")))
                },
                more = h.optInt("more"),
            )
        }

        private fun source(s: JSONObject): Source = when (val kind = s.getString("kind")) {
            "body" -> Source.Body
            "checklist" -> Source.Checklist(s.getBoolean("done"))
            "comment" -> Source.Comment(s.getString("author"), s.getString("at"))
            "file" -> Source.File(s.getString("name"))
            "tag" -> Source.Tag
            else -> throw org.json.JSONException("a hit's source: $kind")
        }

        private fun marks(a: JSONArray) = a.objects().map { Mark(it.getInt("start"), it.getInt("end")) }

        private fun JSONArray.objects() = List(length()) { getJSONObject(it) }

        private fun JSONObject.optStringOrNull(key: String) = if (isNull(key)) null else optString(key)
    }
}
