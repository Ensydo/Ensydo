package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.ui.CommentEdit
import org.json.JSONObject

/** An edit, a delete or its Undo of comment [id] (as it was sent) that failed: the core's `Call::Comment`, [change] `edit`, `delete` or `restore`. */
@Immutable
data class CommentChange(val id: String, val change: String) {
    companion object {
        private val CHANGES = setOf("edit", "delete", "restore")

        /** Of a failed call's end. */
        fun parse(call: JSONObject?): CommentChange? =
            call?.takeIf { it.optString("call") == "comment" }?.let { CommentChange(it.getString("id"), it.getString("change")) }

        /** Of an event of the `comments` feature the core never got ([com.ensydo.nativeapp.core.Driver.hold]). */
        fun of(event: JSONObject): CommentChange? =
            event.takeIf { it.optString("feature") == "comments" && it.optString("event") in CHANGES }?.let { CommentChange(it.getString("id"), it.getString("event")) }
    }
}

/**
 * The edits and Undos of comments that were sent, kept so that one that fails loses nothing: the
 * text goes back into its comment's editor, the Undo's toast is up again. Only the core says that
 * one failed ([failed]); the main thread's.
 */
// @feature:comments.reply-edit-delete
internal class CommentChanges {
    private val edits = mutableMapOf<String, CommentEdit>()
    private val undos = mutableMapOf<String, UndoToast>()

    /** Edits that failed while their comment was being edited again: each is open again after that one. */
    private val waiting = mutableMapOf<String, ArrayDeque<CommentEdit>>()
    private var failures = 0

    /** What to do about one that failed: the toast to show, the one with an Undo that's up again after it, and the edit to open again. */
    data class Failed(val toast: UndoToast, val then: UndoToast? = null, val edit: CommentEdit? = null)

    fun saving(id: String, edit: CommentEdit) {
        edits[id] = edit
    }

    fun waits(id: String, edit: CommentEdit) {
        waiting.getOrPut(id) { ArrayDeque() }.addLast(edit)
    }

    /** The edit to open now that the one of comment [id] is saved or cancelled. */
    fun next(id: String): CommentEdit? = waiting[id]?.removeFirstOrNull()

    fun restoring(toast: UndoToast) {
        undos[toast.restore] = toast
    }

    /** [up]: the toast on screen. */
    fun failed(of: CommentChange, error: String, up: UndoToast? = null): Failed {
        // An Undo that failed stays offered, unless there's nothing to put back.
        val undo = (if (of.change == "restore") undos.remove(of.id) else null)?.takeIf { error != COMMENT_GONE }
        // Another change's Undo isn't lost over this one; the delete's own is, as nothing was deleted.
        val other = up?.takeUnless { it.note || it.call in HELD || (it.kind == "commentDeleted" && it.restore == of.id) }
        val kind = when {
            error == COMMENT_GONE -> "commentGone"
            editDidNotFit("comment", error) -> "notSavedFull"
            else -> "notSaved"
        }
        // In place of "Comment deleted", which it wasn't.
        val said = UndoToast(undo = 0, kind = kind, count = 0, call = "comments", note = true)
        return Failed(said, undo ?: other, if (of.change == "edit") edits.remove(of.id)?.copy(again = ++failures) else null)
    }

    fun clear() {
        edits.clear()
        undos.clear()
        waiting.clear()
    }

    private companion object {
        /** Toasts whose going away is what carries their action out: they don't come back. */
        val HELD = setOf("purge", AttachActions.STAGED_EDIT)
    }
}
