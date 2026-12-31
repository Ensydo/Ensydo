package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.screens.titleLinks
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * A date of a task (its start or deadline), how many days it is from today and how its day is
 * said ([word]: `today`, `tomorrow`, `yesterday`, `weekday`, `date`, `dateWithYear`; the core's `DateFact`).
 */
@Immutable
data class DateFact(val date: String, val time: String?, val days: Int, val word: String = "date")

/**
 * The one date a row shows and how (the core's `RowDate`): [deadline] or the start, what's said
 * of it ([said]: `date`, `time` or `nothing`), its [tone] (`plain`, `today`, `late`) and icons.
 */
@Immutable
data class RowWhen(
    val deadline: Boolean,
    val date: DateFact,
    val said: String,
    val tone: String,
    val repeat: Boolean,
    val calendar: Boolean,
    val bell: Boolean,
    /** A deadline counting down: the days left. */
    val left: Int? = null,
)

/** Done out of all, of a task's subtasks and checklist lines (the core's `Progress`). */
@Immutable
data class Progress(val done: Int, val total: Int)

/** The icon and colour of a row's list (the core's `ListMark`). */
@Immutable
data class RowMark(val glyph: ListGlyph, val color: String?, val inbox: Boolean)

/**
 * The area a row's list is in, said before the list (the core's `RowArea`): [name], or for the two
 * the app names itself null, and [shared] says which ("Shared with you", else the first area).
 * [listName]: the list as it's said after the area, when that isn't the row's own.
 */
@Immutable
data class RowArea(val name: String?, val shared: Boolean = false, val listName: String? = null)

/**
 * A task as a row shows it: the core's row (`crates/ensydo-core/src/screens/row.rs` `TaskRow`),
 * facts only; the row words and colours them. The open list's legacy view (`ViewItem`) has only
 * [id], [title] and [done]; the rest keep their defaults there.
 */
@Immutable
data class TaskRow(
    val id: String,
    val title: String,
    val done: Boolean,
    val listId: String? = null,
    val listName: String? = null,
    /** Its list's icon and colour; null where the core doesn't give them. */
    val listMark: RowMark? = null,
    /** The area to say before its list; null where it's obvious. */
    val area: RowArea? = null,
    /** Its section's name (empty: untitled), on pages not grouped by section. */
    val sectionName: String? = null,
    /** `task` or `note`. */
    val kind: String = "task",
    /** Completed as won't do. */
    val cancelled: Boolean = false,
    val hasNotes: Boolean = false,
    /** 0 (none) to 3 (high). */
    val priority: Int = 0,
    val pinned: Boolean = false,
    val start: DateFact? = null,
    val deadline: DateFact? = null,
    /** Its deadline has passed. */
    val missed: Boolean = false,
    val repeats: Boolean = false,
    /** Has reminders on its start or its deadline. */
    val reminds: Boolean = false,
    val progress: Progress? = null,
    /** Its subtasks alone, while [progress] counts a checklist too. */
    val subtasks: Progress? = null,
    val tags: List<String> = emptyList(),
    /** The first tag's colour name, as the core picks it. */
    val tagColor: String? = null,
    /** The date the row shows, as the core picks it. */
    val `when`: RowWhen? = null,
    /** Who it's assigned to (a user id). */
    val assignee: String? = null,
    /** Them, to draw; null where the screen doesn't say (the core's `rowPeople`). */
    val who: CardAssignee? = null,
    /** Its parent's id, for a subtask. */
    val parent: String? = null,
    val comments: Int = 0,
    /** Comments by others not read yet. */
    val unread: Int = 0,
    val attachments: Int = 0,
    /** The links in its title (the core's `titleLinks`), with the tasks they point to. */
    val links: List<TitleLink> = emptyList(),
    /** Its list's colour for the bar at its start in views that mix lists (the list's "Show the list colour on its tasks"); null: none. */
    val tint: String? = null,
    /** In a list the user may only look at: nothing on the row changes it. */
    val lookOnly: Boolean = false,
) {
    companion object {
        /** The core's row (camelCase JSON), the tasks and people it names from [linked]. Call it off the main thread. */
        fun parse(r: JSONObject, linked: RowRefs = RowRefs.None): TaskRow = TaskRow(
            id = r.getString("id"),
            title = r.getString("title"),
            done = r.getBoolean("done"),
            listId = r.text("listId"),
            listName = r.text("listName"),
            listMark = r.optJSONObject("listMark")?.let { RowMark(listGlyph(it.getJSONObject("icon")), it.text("color"), it.optBoolean("inbox")) },
            tint = r.text("tint"),
            lookOnly = r.optBoolean("lookOnly"),
            area = r.optJSONObject("area")?.let {
                RowArea(if (it.optString("kind") == "named") it.optString("name") else null, it.optString("kind") == "sharedWithYou", it.text("listName"))
            },
            // (Empty is an untitled one.)
            sectionName = if (r.isNull("sectionName")) null else r.optString("sectionName"),
            kind = r.text("kind") ?: "task",
            cancelled = r.optBoolean("cancelled"),
            hasNotes = r.optBoolean("hasNotes"),
            priority = r.optInt("priority"),
            pinned = r.optBoolean("pinned"),
            start = r.optJSONObject("start")?.let(::date),
            deadline = r.optJSONObject("deadline")?.let(::date),
            missed = r.optBoolean("missed"),
            repeats = r.optBoolean("repeats"),
            reminds = r.optBoolean("reminds"),
            progress = r.optJSONObject("progress")?.let { Progress(it.optInt("done"), it.optInt("total")) },
            subtasks = r.optJSONObject("subtasks")?.let { Progress(it.optInt("done"), it.optInt("total")) },
            tags = r.optJSONArray("tags")?.strings().orEmpty(),
            tagColor = r.text("tagColor"),
            `when` = r.optJSONObject("when")?.let {
                RowWhen(
                    deadline = it.optBoolean("deadline"),
                    date = date(it.getJSONObject("date")),
                    said = it.text("said") ?: "date",
                    tone = it.text("tone") ?: "plain",
                    repeat = it.optBoolean("repeat"),
                    calendar = it.optBoolean("calendar"),
                    bell = it.optBoolean("bell"),
                    left = if (it.isNull("left")) null else it.optInt("left"),
                )
            },
            assignee = r.text("assignee"),
            who = r.text("assignee")?.let { linked.who(r.text("listId"), it) },
            parent = r.text("parent"),
            comments = r.optInt("comments"),
            unread = r.optInt("unread"),
            attachments = r.optInt("attachments"),
            links = titleLinks(r, linked.tasks),
        )

        internal fun date(d: JSONObject) = DateFact(d.getString("date"), d.text("time"), d.optInt("days"), d.text("word") ?: "date")

        internal fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }

        private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
    }
}
