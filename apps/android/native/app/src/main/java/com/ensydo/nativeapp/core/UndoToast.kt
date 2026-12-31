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
    /** `done`, `wontDo`, `trashed`, `moved`, `restoredToInbox`, `dated`, `pinned`, `prioritized`, `kinded`, `duplicated`, `listArchived`, `listTrashed`, `listDuplicated`, `shopping`, `sectionDeleted`, `templateSaved`, `templateDeleted`, `filterDeleted`, `droppedDay`, `droppedPriority`, `droppedColumn`, `tagRenamed`, `tagRemoved`, `taskMade`, `routineMade` or the shell's `commentDeleted`, `commentGone`, `checklistDeleted`, `exportFailed`, `calendarRemoved`, `attachmentRemoved`, `pictureEdited`, `drawingSaved`, `attachFailed`, `linkCopied`, `linkUnknown`, `trashEmptied`, `notSaved`, `notSavedFull`, `startHidden`, `startDone` and `startLater`. */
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
    /** A Duplicate whose copy couldn't take its files (offline). */
    val filesLeft: Boolean = false,
    /** The list archived or deleted; empty: "Untitled". */
    val name: String = "",
    /** Archived, or taken out of the archive. */
    val archived: Boolean = false,
    /** A list became a shopping list, or stopped being one (`shopping`). */
    val turnedOn: Boolean = false,
    /** A list's Delete took the lists inside it along (`listTrashed`). */
    val inside: Boolean = false,
    /** The date a drop took from its neighbour (`droppedDay`); none: no date. */
    val day: DateFact? = null,
    /** The priority a drop took from its neighbour (`droppedPriority`). */
    val level: Int = 0,
    /** A drop on Today (kind `droppedToday`, with [day] when it's on today now): into This Evening (true), out of it (false), neither (null). */
    val evening: Boolean? = null,
    /** A drop in a board's column (`droppedColumn`): its dates taken off, it got the priority [level], the tag it got or lost. */
    val noDate: Boolean = false,
    val leveled: Boolean = false,
    val tag: String = "",
    val untag: String = "",
    /** The call whose Undo it is: `batch`, `lists` (a list's Archive or Delete), or `files` (an attachment's Remove, undone by its `restore`). */
    val call: String = "batch",
    /** A deleted comment's or removed calendar's id, or a deleted checklist line's task: its Undo restores it ([call]'s `restore`), the shell's own toast. */
    val restore: String = "",
    /** The task the deleted comment was on (`commentDeleted`) and when it was written: the Undo finds it there once the task was moved. */
    val on: String = "",
    val at: String? = null,
    /** What it said: tells it from others written at the same moment. */
    val was: String? = null,
    /** A deleted checklist line (`checklistDeleted`, of task [restore]): its Undo is the core's `checklist.restore`. */
    val line: String = "",
    /** What a Duplicate left in the original (`listDuplicated`), in order: `done`, `comments`, `files`, `assignees`. */
    val left: List<String> = emptyList(),
    /** The list its Undo shows again (a Duplicate's original, the core's `of`); empty: none. */
    val show: String = "",
    /** The saved filter its Undo brings back and shows (`filterDeleted`); empty: none. */
    val filter: String = "",
    /** A note without an Undo, up for [com.ensydo.nativeapp.ui.NOTE_MS] (the web's `feedback.warn`): the shell's `exportFailed`. */
    val note: Boolean = false,
    /** Why a new task's file didn't attach (`attachFailed`): the core's code. */
    val code: String = "",
    /** A removed attachment's item (task or comment) and id (`files`). */
    val item: String = "",
    val attachment: String = "",
    /** The edited picture attached in its place (`pictureEdited`, `drawingSaved`): the Undo takes it out again. */
    val instead: String = "",
    /** The task an event made (`taskMade`), or the first one moved (`moved`, `restoredToInbox`), where it is now: its Show opens it. */
    val task: String = "",
    /** The list a move went to, by its id (`moved`; the Inbox, `restoredToInbox`): Show opens it at [task]. */
    val to: String = "",
    /** The id [task] had in its deleted list (`restoredToInbox`): a card open on it goes on with [task]. */
    val from: String = "",
    /** A move within its list (`moved`): the toast names the section instead. */
    val within: Within? = null,
    /** A move into a list that's a notebook as its screen reads it, the view type the user picked on any device first (`moved`, 6zRmgfRH): what went there is notes now. */
    val notebook: Boolean = false,
    /** What Empty trash deletes for good once it goes (`trashEmptied`): tasks and the user's lists. */
    val tasks: List<String> = emptyList(),
    val lists: List<String> = emptyList(),
) {

    /**
     * The section a move within its list went to: its [name] (empty: "Untitled"; null: "No
     * section"). [apart]: a subtask that's in another section than its parent now, so the toast
     * offers to make it a task too.
     */
    @Immutable
    data class Within(val name: String?, val apart: Boolean = false)

    /** Whether a call's end ([call], the Undo number it answers: [undid]) is this Undo's own reply. */
    fun answeredBy(call: String, undid: Long?): Boolean = call == this.call && undid == undo

    companion object {
        /** The `undo` of a [call]'s end (`batch` or `lists`); null when it has none. */
        fun parse(undo: JSONObject?, call: String = "batch"): UndoToast? {
            val u = undo ?: return null
            val t = u.optJSONObject("toast") ?: return null
            return UndoToast(
                undo = u.getLong("undo"),
                call = call,
                kind = t.getString("kind"),
                count = t.optInt("count"),
                movedOn = t.optBoolean("movedOn"),
                next = t.optJSONObject("next")?.let(TaskRow::date),
                list = t.optString("list"),
                inbox = t.optBoolean("inbox"),
                unpinned = t.optBoolean("unpinned"),
                into = t.optString("into"),
                filesLeft = t.optBoolean("filesLeft"),
                name = t.optString("name"),
                archived = t.optBoolean("archived"),
                turnedOn = t.optBoolean("on"),
                inside = t.optBoolean("inside"),
                day = t.optJSONObject("day")?.let(TaskRow::date),
                level = t.optInt("level"),
                evening = if (t.has("evening") && !t.isNull("evening")) t.getBoolean("evening") else null,
                noDate = t.optBoolean("noDate"),
                leveled = t.has("level") && !t.isNull("level"),
                tag = if (t.isNull("tag")) "" else t.optString("tag"),
                untag = if (t.isNull("untag")) "" else t.optString("untag"),
                show = t.optString("of"),
                filter = t.optString("filter"),
                task = t.optString("task"),
                to = t.optString("to"),
                from = t.optString("from"),
                notebook = t.optBoolean("notebook"),
                within = t.optJSONObject("within")?.let { Within(if (it.isNull("name")) null else it.getString("name"), it.optBoolean("apart")) },
                left = t.optJSONArray("left")?.let { a -> List(a.length()) { a.optString(it) } }.orEmpty(),
            )
        }
    }
}
