package com.ensydo.nativeapp.notes

/**
 * A text field's change as the core's edits. Which edit it is (typing, Enter, Backspace, a paste) is
 * read off the change; what the edit does to the note is the core's (`Edit` in
 * `crates/ensydo-core/src/markdown/edit`).
 */
sealed interface EditOp {
    /** The caret's offset in the row when the edit is made (the core's `Caret.offset`). */
    val offset: Int

    data class Replace(val from: Int, val to: Int, val text: String) : EditOp {
        override val offset get() = from
    }

    data class Enter(override val offset: Int) : EditOp
    data class ShiftEnter(override val offset: Int) : EditOp
    /** A paste of [text], with [html] beside it when the clipboard has some (the core decides whether it is a table's cells). */
    data class Paste(val text: String, override val offset: Int, val html: String? = null) : EditOp
    data object Backspace : EditOp {
        override val offset get() = 0
    }

    data class Tab(override val offset: Int) : EditOp
    data class ShiftTab(override val offset: Int) : EditOp
    data object ToggleCheck : EditOp {
        override val offset get() = 0
    }

    /** The link menu's Save: [from]..[to] (the link) becomes [text] linked to [href] (the core's `setLink`). */
    data class SetLink(val from: Int, val to: Int, val text: String, val href: String) : EditOp {
        override val offset get() = from
    }

    /** The link menu's Remove: [from]..[to] keeps its text without the link (the core's `unlink`). */
    data class Unlink(val from: Int, val to: Int) : EditOp {
        override val offset get() = from
    }

    /**
     * A mark's shortcut (`bold`, `italic`, `strike` or `code`; the core's `toggleMark`): on the text from
     * [anchor] to the caret at [offset], without one for what is typed next; on a range of cells, or a
     * picture selected as a node, the core's selection.
     */
    data class ToggleMark(val mark: String, override val offset: Int = 0, val anchor: Int? = null) : EditOp

    /**
     * An edit of a range of table cells (`crates/ensydo-core/src/markdown/edit/cells.rs`): made where
     * the core's caret is (the range's head cell), never moved to another row.
     */
    sealed interface Cells : EditOp

    /** Shift and an arrow in a table cell, at [offset] (the core's `selectCells`). */
    data class SelectCells(val dir: CellDir, override val offset: Int) : Cells

    /** A drag across the cells of the table at [table], from [anchor] to [head] (`[row, column]`; the core's `dragCells`). */
    data class DragCells(val table: List<Int>, val anchor: List<Int>, val head: List<Int>) : Cells {
        override val offset get() = 0
    }

    /** A click with Shift on the cell [head] (`[row, column]`) of the table at [table] (the core's `extendCells`). */
    data class ExtendCells(val table: List<Int>, val head: List<Int>) : Cells {
        override val offset get() = 0
    }

    /** An arrow without Shift on a range of cells, or at a cell's edge with the caret at [offset] (the core's `arrow`). */
    data class Arrow(val dir: CellDir, override val offset: Int = 0) : Cells

    /** A cut of a range of cells, after their text was copied (the core's `cut`). */
    data object Cut : Cells {
        override val offset get() = 0
    }
}

/** An arrow key's direction, as the core's `Dir`. */
enum class CellDir(val json: String) { Left("left"), Right("right"), Up("up"), Down("down") }

/**
 * This edit as made at the caret the core gave after the edits before it, when those moved the caret
 * to another row (Enter, Backspace, Tab, an input rule that made a list): what was typed meanwhile
 * goes where the caret is now, at [offset] of that row, whose text is [rowText]; over the selection
 * from [anchor] to [offset] when the core selected a stretch of the row (Tab into a table cell).
 */
fun EditOp.atCaret(offset: Int, rowText: String, anchor: Int? = null): EditOp = when {
    anchor != null && anchor != offset && (this is EditOp.Replace || this == EditOp.Backspace) -> {
        val text = (this as? EditOp.Replace)?.text.orEmpty()
        EditOp.Replace(minOf(anchor, offset), maxOf(anchor, offset), text)
    }
    else -> atCaretIn(offset, rowText)
}

private fun EditOp.atCaretIn(offset: Int, rowText: String): EditOp = when (this) {
    is EditOp.Replace ->
        if (text.isNotEmpty()) EditOp.Replace(offset, offset, text)
        // At the row's start, a deletion is Backspace there (after `- ` made a list, it undoes it).
        else if (offset == 0) EditOp.Backspace
        else EditOp.Replace(backBy(rowText, offset, to - from), offset, "")
    is EditOp.Enter -> EditOp.Enter(offset)
    is EditOp.ShiftEnter -> EditOp.ShiftEnter(offset)
    is EditOp.Paste -> EditOp.Paste(text, offset, html)
    is EditOp.Tab -> EditOp.Tab(offset)
    is EditOp.ShiftTab -> EditOp.ShiftTab(offset)
    // (The text it was for is in another row now: the mark is for what is typed next.)
    is EditOp.ToggleMark -> copy(offset = offset, anchor = null)
    // Backspace is for a row's start only; further in, it deletes the character before the caret.
    EditOp.Backspace -> if (offset > 0) EditOp.Replace(backBy(rowText, offset, 1), offset, "") else this
    EditOp.ToggleCheck, is EditOp.SetLink, is EditOp.Unlink, is EditOp.Cells -> this
}

/** [offset] stepped back over [count] characters of [text], never into the middle of a surrogate pair. */
private fun backBy(text: String, offset: Int, count: Int): Int {
    var at = offset.coerceAtMost(text.length)
    repeat(count.coerceAtLeast(1)) {
        if (at <= 0) return 0
        at -= if (at >= 2 && text[at - 1].isLowSurrogate() && text[at - 2].isHighSurrogate()) 2 else 1
    }
    return at
}

/**
 * The field's text starts with a zero-width mark: a soft keyboard sends nothing for Backspace with
 * the caret at 0, but deleting this mark is a change, and means Backspace at the row's start.
 */
const val SENTINEL = '​'

object TextDiff {
    /**
     * The edits that turn the row's [old] text into what the field now holds, [new], both with the
     * [SENTINEL] in front ([new] without it: the sentinel was deleted). [composing]: an IME is
     * composing, so a longer insertion is typing, not a paste. [oldStart] is where the selection
     * started in [old] and [newCaret] where the caret is in [new] (-1: unknown): the change is
     * anchored there, so a character equal to its neighbour is put at the caret, not beside it.
     */
    fun edits(old: String, new: String, composing: Boolean = false, oldStart: Int = -1, newCaret: Int = -1): List<EditOp> {
        val before = old.removePrefix(SENTINEL.toString())
        val hadSentinel = new.startsWith(SENTINEL)
        val after = if (hadSentinel) new.substring(1) else new
        if (!hadSentinel && after == before) return listOf(EditOp.Backspace)
        if (after == before) return emptyList()
        val range = anchored(before, after, oldStart - 1, if (hadSentinel) newCaret - 1 else newCaret) ?: greedy(before, after)
        val from = range[0]
        val to = range[1]
        val text = after.substring(from, after.length - (before.length - to))
        val ops = ArrayList<EditOp>(2)
        fun cut() {
            if (to > from) ops += EditOp.Replace(from, to, "")
        }
        when {
            text == "\n" -> {
                cut()
                ops += EditOp.Enter(from)
            }
            text.length > 1 && !composing && (text.contains('\n') || looksLikeMarkdown(text)) -> {
                cut()
                ops += EditOp.Paste(text, from)
            }
            else -> ops += EditOp.Replace(from, to, text)
        }
        return ops
    }

    /** The longest common start and end, not splitting a surrogate pair: [from, to] in [before]. */
    private fun greedy(before: String, after: String): IntArray {
        var start = 0
        val max = minOf(before.length, after.length)
        while (start < max && before[start] == after[start]) start++
        if (start > 0 && before[start - 1].isHighSurrogate()) start--
        var end = 0
        while (end < max - start && before[before.length - 1 - end] == after[after.length - 1 - end]) end++
        if (end > 0 && after[after.length - end].isLowSurrogate()) end--
        return intArrayOf(start, before.length - end)
    }

    /** The change that ends at the caret ([newCaret] in [after]) and starts at the old selection's start, when the text says so. */
    private fun anchored(before: String, after: String, oldStart: Int, newCaret: Int): IntArray? {
        if (oldStart < 0 || newCaret !in 0..after.length) return null
        val tail = after.length - newCaret
        if (tail > before.length || !before.endsWith(after.substring(newCaret))) return null
        val end = before.length - tail
        val cap = minOf(end, newCaret)
        var from = oldStart
        if (from > cap || !before.regionMatches(0, after, 0, from)) {
            from = 0
            while (from < cap && before[from] == after[from]) from++
        }
        return intArrayOf(from, end)
    }

    private val markdownish = Regex(
        """(^|\n)\s*(#{1,6} |[-*+] |\d+[.)] |> |```)|\*\*|~~|]\(|`[^`]+`|\[[ xX]] """,
    )

    /** Whether pasted text reads as Markdown (the core decides what it is). */
    fun looksLikeMarkdown(text: String): Boolean = markdownish.containsMatchIn(text)

    /**
     * The spans after the text changed by [edit] (a [EditOp.Replace]), so the field keeps its look
     * until the core's rows arrive: spans before the change stay, after it move, one around it grows.
     */
    fun shiftSpans(spans: List<NoteSpan>, edit: EditOp.Replace): List<NoteSpan> {
        val n = edit.text.length
        val delta = n - (edit.to - edit.from)
        return spans.mapNotNull { s ->
            val from = when {
                s.from >= edit.to -> s.from + delta
                s.from > edit.from -> edit.from + n
                else -> s.from
            }
            val to = when {
                s.to > edit.to -> s.to + delta
                s.to > edit.from -> edit.from + n
                else -> s.to
            }
            if (to > from) s.copy(from = from, to = to) else null
        }
    }
}
