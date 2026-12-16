package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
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
    val tags: List<String> = emptyList(),
    /** The first tag's colour name, as the core picks it. */
    val tagColor: String? = null,
    /** The date the row shows, as the core picks it. */
    val `when`: RowWhen? = null,
    /** Who it's assigned to (a user id). */
    val assignee: String? = null,
    /** Its parent's id, for a subtask. */
    val parent: String? = null,
    val comments: Int = 0,
    /** Comments by others not read yet. */
    val unread: Int = 0,
    val attachments: Int = 0,
) {
    companion object {
        /** The core's row (camelCase JSON). Call it off the main thread. */
        fun parse(r: JSONObject): TaskRow = TaskRow(
            id = r.getString("id"),
            title = r.getString("title"),
            done = r.getBoolean("done"),
            listId = r.text("listId"),
            listName = r.text("listName"),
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
            parent = r.text("parent"),
            comments = r.optInt("comments"),
            unread = r.optInt("unread"),
            attachments = r.optInt("attachments"),
        )

        internal fun date(d: JSONObject) = DateFact(d.getString("date"), d.text("time"), d.optInt("days"), d.text("word") ?: "date")

        internal fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }

        private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
    }
}
