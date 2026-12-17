package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import org.json.JSONObject

/**
 * A bulk action's toast and the number its Undo sends back: the core's `Undoable`
 * (`crates/ensydo-core/src/features/batch.rs`), parsed on the core's thread. The core picks what
 * it says ([kind], the counts, the list, the next start); [undoText] has the words.
 */
@Immutable
data class UndoToast(
    val undo: Long,
    /** `done`, `trashed`, `moved`, `dated`, `pinned`, `prioritized` or `kinded`. */
    val kind: String,
    val count: Int,
    /** A repeating task alone that moved on to its next occurrence. */
    val movedOn: Boolean = false,
    /** Its next start. */
    val next: DateFact? = null,
    /** The list a move went to; empty: "another list". */
    val list: String = "",
    val inbox: Boolean = false,
    /** A Pin that unpinned them. */
    val unpinned: Boolean = false,
    /** What a Turn into made them: `note` or `task`. */
    val into: String = "",
) {
    companion object {
        /** The `undo` of a `batch` call's end; null when it has none. */
        fun parse(undo: JSONObject?): UndoToast? {
            val u = undo ?: return null
            val t = u.optJSONObject("toast") ?: return null
            return UndoToast(
                undo = u.getLong("undo"),
                kind = t.getString("kind"),
                count = t.optInt("count"),
                movedOn = t.optBoolean("movedOn"),
                next = t.optJSONObject("next")?.let(TaskRow::date),
                list = t.optString("list"),
                inbox = t.optBoolean("inbox"),
                unpinned = t.optBoolean("unpinned"),
                into = t.optString("into"),
            )
        }
    }
}
