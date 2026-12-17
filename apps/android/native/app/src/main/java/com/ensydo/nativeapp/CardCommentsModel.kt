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
        )
    }
}

/** A task's comments, oldest first, and up to when they're read once shown (the card's `readUpTo`). */
@Immutable
data class CardComments(val comments: List<CardComment> = emptyList(), val readUpTo: String? = null) {
    companion object {
        fun parse(card: JSONObject) = CardComments(
            card.optJSONArray("comments")?.let { a -> List(a.length()) { CardComment.parse(a.getJSONObject(it)) } } ?: emptyList(),
            card.text("readUpTo"),
        )
    }
}
