package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.tagColors
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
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

    /** By [author] ([name] their profile's, empty: none; [you] the user; [face] how they're drawn), [ago] (null: just now). */
    data class Comment(val author: String, val at: String, val name: String = "", val you: Boolean = false, val ago: Ago? = null, val face: CardAssignee? = null) : Source

    data class File(val name: String) : Source

    /** A tag, its [color] as stored (null: cut in the text, so not told). */
    data class Tag(val color: String?) : Source
}

/** How long ago, in its largest whole unit (the core's `Ago`). */
@Immutable
data class Ago(val count: Int, val unit: Unit) {
    enum class Unit { Day, Hour, Minute }

    companion object {
        /** The core's `Ago` (`{"count":2,"unit":"hour"}`). */
        fun parse(a: JSONObject): Ago {
            val unit = when (val u = a.getString("unit")) {
                "day" -> Unit.Day
                "hour" -> Unit.Hour
                "minute" -> Unit.Minute
                else -> throw org.json.JSONException("an ago's unit: $u")
            }
            return Ago(a.getInt("count"), unit)
        }
    }
}

/** The line under a found task: a bit of text around the first word, the words marked. */
@Immutable
data class Context(val source: Source, val text: String, val marks: List<Mark>)

/** A found task (the core's `TaskHit`). */
@Immutable
data class Hit(val task: TaskRow, val marks: List<Mark>, val context: Context?, val more: Int)

/** A list's icon and colour (the core's `ListMark`), drawn with [com.ensydo.nativeapp.ui.ListMark] as Browse draws them. */
@Immutable
data class HitMark(val glyph: ListGlyph, val color: String?, val inbox: Boolean)

/** A found list; [section] is the section whose name matched when the list's didn't. */
@Immutable
data class ListHit(val id: String, val name: String, val section: String?, val mark: HitMark? = null)

/** A filter's kind (the core's `FilterKind`), with what it is typed as. */
enum class FilterKind(val prefix: String) {
    Tag("#"),
    List("in:"),
    Person("@"),
    Status("is:"),
}

/**
 * A filter on or offered (the core's `FilterOption`): [token] is what it is in a query (`#travel`,
 * `in:<list id>`, `@<user id>`, `is:done`); [name] the tag, list name (empty: untitled), person's
 * name, or `open`/`done`; [you] the person is the user, [face] how they're drawn; [mark] a list's icon and colour; [color] a tag's.
 */
@Immutable
data class FilterOption(val kind: FilterKind, val token: String, val name: String, val you: Boolean = false, val mark: HitMark? = null, val face: CardAssignee? = null, val color: String? = null)

/** A filter the last words typed, [words], could mean (the core's `Suggestion`): picked, it takes their place. */
@Immutable
data class Suggestion(val option: FilterOption, val words: List<String>)

/**
 * What search shows for [query] (crates/ensydo-core `screens/search.rs` `SearchResults`): with
 * nothing typed ([recent]), the tasks opened last here, then the recently changed, and the first tags; typed, the found
 * tasks, lists, tags and calendar events. [filters] are the query's filters; while one is being typed at its end
 * ([typing]), [options] are what can follow it; else [suggested] are the filters the words could mean. In the core's order; nothing here sorts or filters.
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
    val filters: List<FilterOption> = emptyList(),
    val typing: FilterKind? = null,
    val options: List<FilterOption> = emptyList(),
    val suggested: List<Suggestion> = emptyList(),
    /** The shown calendars' events the words find (feature search.events). */
    val events: List<EventHit> = emptyList(),
    /** The tasks related by meaning that the words didn't find, best first, shown after [tasks] (feature search.by-meaning; no words marked, no reason given). */
    val related: List<Hit> = emptyList(),
    /** The colours of the tags it names, as stored, by tag (the core's `tagColors`). */
    val tagColors: Map<String, String> = emptyMap(),
) {
    /** Typed, and nothing found (tags aren't: they're offered as filters). */
    val none get() = !recent && tasks.isEmpty() && lists.isEmpty() && events.isEmpty() && related.isEmpty()

    /** A filter other than a tag is being typed: what can follow it shows instead of results. */
    val picking get() = typing != null && typing != FilterKind.Tag

    /** The kind whose every filter [options] are: only its prefix is there. */
    val browsed get() = typing?.takeIf { query.endsWith(it.prefix, ignoreCase = true) }

    /** Whether those were asked for apart from what's [typed] ([SearchViewModel.browse]). */
    fun browsedBesides(typed: String): Boolean = browsed?.let { !typed.endsWith(it.prefix, ignoreCase = true) } ?: false

    companion object {
        /** Pictures decoded: call it off the main thread. */
        fun parse(json: JSONObject): SearchModel = parse(json, RowRefs.of(json).people, json.tagColors())

        private fun lastWords(json: JSONObject, count: Int) = json.getString("query").split(Regex("\\s+")).filter { it.isNotEmpty() }.takeLast(count)

        private fun parse(json: JSONObject, people: Map<String, CardAssignee>, colors: Map<String, String>) = SearchModel(
            query = json.getString("query"),
            tasks = json.getJSONArray("tasks").objects().map { hit(it, people, colors) },
            hiddenTasks = json.optInt("hiddenTasks"),
            lists = json.getJSONArray("lists").objects().map { l ->
                ListHit(l.getString("id"), l.getString("name"), l.optStringOrNull("section"), mark(l))
            },
            tags = json.getJSONArray("tags").let { a -> List(a.length()) { a.getString(it) } },
            hiddenTags = json.optInt("hiddenTags"),
            recent = json.getBoolean("recent"),
            filters = json.optJSONArray("filters")?.objects()?.map { option(it, people, colors) }.orEmpty(),
            typing = json.optStringOrNull("typing")?.let(::kind),
            options = json.optJSONArray("options")?.objects()?.map { option(it, people, colors) }.orEmpty(),
            suggested = json.optJSONArray("suggested")?.objects()?.map { Suggestion(option(it, people, colors), lastWords(json, it.getInt("replaces"))) }.orEmpty(),
            events = json.optJSONArray("events")?.objects()?.map(EventHit::parse).orEmpty(),
            related = json.optJSONArray("related")?.objects()?.map { Hit(TaskRow.parse(it.getJSONObject("row")), emptyList(), null, 0) }.orEmpty(),
            tagColors = colors,
        )

        private fun kind(k: String): FilterKind = when (k) {
            "tag" -> FilterKind.Tag
            "list" -> FilterKind.List
            "person" -> FilterKind.Person
            "status" -> FilterKind.Status
            else -> throw org.json.JSONException("a filter's kind: $k")
        }

        private fun option(o: JSONObject, people: Map<String, CardAssignee>, colors: Map<String, String>): FilterOption {
            val kind = kind(o.getString("kind"))
            val token = o.getString("token")
            val face = if (kind == FilterKind.Person) people[token.removePrefix(kind.prefix)] else null
            val name = o.getString("name")
            val color = if (kind == FilterKind.Tag) colors[name] else null
            return FilterOption(kind, token, name, o.optBoolean("you"), o.optJSONObject("mark")?.let(::mark), face, color)
        }

        private fun mark(m: JSONObject): HitMark? =
            m.optJSONObject("icon")?.let { HitMark(listGlyph(it), m.optStringOrNull("color"), m.optBoolean("inbox")) }

        private fun hit(h: JSONObject, people: Map<String, CardAssignee>, colors: Map<String, String>): Hit {
            val row = h.getJSONObject("row")
            return Hit(
                task = TaskRow.parse(row),
                marks = marks(h.getJSONArray("title")),
                context = h.optJSONObject("context")?.let { c ->
                    Context(source(c, people, colors), c.getString("text"), marks(c.getJSONArray("ranges")))
                },
                more = h.optInt("more"),
            )
        }

        private fun source(c: JSONObject, people: Map<String, CardAssignee>, colors: Map<String, String>): Source = c.getJSONObject("source").let { s ->
            when (val kind = s.getString("kind")) {
                "body" -> Source.Body
                "checklist" -> Source.Checklist(s.getBoolean("done"))
                "comment" -> Source.Comment(
                    author = s.getString("author"),
                    at = s.getString("at"),
                    name = s.optString("name"),
                    you = s.optBoolean("you"),
                    ago = s.optJSONObject("ago")?.let(Ago::parse),
                    face = people[s.getString("author")],
                )
                "file" -> Source.File(s.getString("name"))
                "tag" -> Source.Tag(colors[c.getString("text").removePrefix("#")])
                else -> throw org.json.JSONException("a hit's source: $kind")
            }
        }

        private fun marks(a: JSONArray) = a.objects().map { Mark(it.getInt("start"), it.getInt("end")) }

        private fun JSONArray.objects() = List(length()) { getJSONObject(it) }

        private fun JSONObject.optStringOrNull(key: String) = if (!has(key) || isNull(key)) null else optString(key)
    }
}

/**
 * A calendar event search found (the core's `search_events.rs` `EventHit`): what opens its details
 * ([key]), its title, its calendar's colour, and when, which [eventWhen] words.
 */
@Immutable
data class EventHit(
    val key: String,
    val title: String,
    val color: String,
    val date: String,
    val days: Long,
    val thisYear: Boolean,
    /** A timed one's start, minutes from midnight; null: all day. */
    val start: Int?,
) {
    companion object {
        fun parse(e: JSONObject) = EventHit(
            key = e.getString("key"),
            title = e.getString("title"),
            color = e.getString("color"),
            date = e.getString("date"),
            days = e.getLong("days"),
            thisYear = e.getBoolean("thisYear"),
            start = if (e.isNull("start")) null else e.getInt("start"),
        )
    }
}
