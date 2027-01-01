package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow.Companion.text
import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject

/**
 * A comment on a task's card: the core's `Comment` (crates/ensydo-core/src/screens/task.rs),
 * parsed off the main thread.
 */
@Immutable
data class CardComment(
    val id: String,
    /** What it says (Markdown). */
    val body: String,
    /** How long ago it was written; none: just now. */
    val ago: Ago?,
    val edited: Boolean,
    /** The user wrote it: theirs to edit and delete, and it's said "You". */
    val own: Boolean,
    /** By someone else, after the user last read the comments: its dot. */
    val unread: Boolean,
    /** Its author's name (empty: "Someone") and avatar. */
    val author: CardAssignee,
    /** The code in a link to it: the task's link with `#c-<code>` after it. */
    val code: String = "",
    /** Its files, oldest first (the core's `Attachment`s, as a task's). */
    val files: List<CardAttachment> = emptyList(),
    /** When it was written (ISO time): the same once its task is moved to another list, where it's a new comment. */
    val at: String? = null,
) {
    companion object {
        fun parse(j: JSONObject): CardComment = CardComment(
            id = j.getString("id"),
            body = j.optString("body"),
            ago = j.optJSONObject("ago")?.let(Ago::parse),
            edited = j.text("editedAt") != null,
            own = j.optBoolean("own"),
            unread = j.optBoolean("unread"),
            author = CardAssignee.of(j.text("author").orEmpty(), j.optString("name"), j.optBoolean("own"), j.getJSONObject("avatar")),
            code = j.optString("code"),
            files = CardAttachment.parseList(j.optJSONArray("files")),
            at = j.text("createdAt"),
        )
    }
}

/** Where a comment was as shown (the core's `Written`): its task and when it was written ([at]), which find it once another device moved the task. */
internal fun JSONObject.putWritten(taskId: String, at: String?, was: String? = null): JSONObject {
    if (taskId.isEmpty() || at == null) return this
    if (was != null) put("was", was)
    return put("on", JSONObject().put("taskId", taskId).put("createdAt", at))
}

/** The core's error (`comments::GONE`) for an edit, delete or Undo whose comment is nowhere: nothing was changed. */
internal const val COMMENT_GONE = "comment_gone"

/**
 * A task's comments, oldest first, up to when they're read once shown (the card's `readUpTo`), and
 * the comment written on it and not sent, kept on this device (the card's `draft`). [loaded]: from
 * the core's card (not the empty stand-in while it's read). [former]: the ids the task had before
 * it was moved to another list, newest first. [shown]: the core has the card show its comments, as
 * there's someone to write to in its list, or something written (the card's `commentsShown`).
 */
@Immutable
data class CardComments(
    val comments: List<CardComment> = emptyList(),
    val readUpTo: String? = null,
    val draft: String = "",
    val loaded: Boolean = false,
    val former: List<String> = emptyList(),
    val shown: Boolean = false,
) {
    companion object {
        fun parse(card: JSONObject) = CardComments(
            card.optJSONArray("comments")?.let { a -> List(a.length()) { CardComment.parse(a.getJSONObject(it)) } } ?: emptyList(),
            card.text("readUpTo"),
            card.optString("draft"),
            loaded = true,
            former = card.optJSONArray("former")?.let { a -> List(a.length()) { a.getString(it) } } ?: emptyList(),
            shown = card.optBoolean("commentsShown"),
        )
    }
}
