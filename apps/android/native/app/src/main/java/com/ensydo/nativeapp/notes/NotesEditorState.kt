package com.ensydo.nativeapp.notes

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.flow.StateFlow

/**
 * The editor's state: the note as the core holds it, and the one thread that calls the core.
 *
 * The main thread only draws: [send] takes what a text field changed and returns at once; the
 * core's calls (and the JSON on both sides) run in order on [executor], one at a time, each edit on
 * the document its predecessor made. Every edit has a number. The answer of edit n is [model]
 * only if no edit after n was sent meanwhile (the fields show what was typed; the answer that
 * counts all of it comes next), so a keystroke is never undone by a stale answer and the rows
 * don't flicker back.
 *
 * An edit sent while earlier ones are still being made, from a row the caret has since left (Enter
 * moved it to the next row, `- ` made a list), is made at the caret the core's last answer gave
 * ([atCaret]): a keystroke typed after Enter lands in the new row. So is a Backspace typed right
 * after an input rule before its answer came (`**a**`): it is the deletion before the core's caret,
 * which undoes the rule as on the web (the core's `Caret.undo`, sent back with the next edit in its
 * row; the core decides what undoes it, a moved caret drops it).
 *
 * [onChange] hears the Markdown after an edit, never on opening, and only when it differs from
 * the last one it heard (or the note given). It runs where [main] posts to. [reload] ignores a
 * Markdown this editor has heard or been given since it opened.
 *
 * [undo] and [redo] step through the edits as the web's editor does (StarterKit's `UndoRedo`, i.e.
 * `prosemirror-history` with its defaults): edits that follow each other within [GROUP_MS] in the
 * row the last one left the caret in are one step (a word typed, Enter and what is typed after it),
 * [DEPTH] steps are kept, an undo puts back the document and the caret from before the step, and a
 * new edit drops what could be redone. The steps are the core's own documents; nothing is worked
 * out here.
 */
class NotesEditorState(
    private val core: NotesCore,
    markdown: String,
    private val onChange: (String) -> Unit,
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-notes") },
    private val main: (Runnable) -> Unit = Handler(Looper.getMainLooper())::post,
    private val now: () -> Long = SystemClock::uptimeMillis,
) {
    private val sent = AtomicInteger(0)
    private val _model = MutableStateFlow<NotesModel?>(null)

    /** The note to draw; null until the core opened it. */
    val model: StateFlow<NotesModel?> = _model

    // Main thread: the Markdown the owner has (given, or heard from here) since the note was opened, newest last.
    private val known = ArrayDeque<String>().apply { add(markdown) }

    // Main thread: the row the last edit was sent in.
    private var lastPath: List<Int>? = null

    // Main thread: the number of the last answer that came back, shown or not.
    private var answered = 0

    // The core's thread: the last answer, the document the next edit builds on.
    private var last: NotesModel? = null

    // The core's thread: the documents before each step (newest last), the ones undone (newest
    // last), and when the last edit that changed the document was made (0: the next one starts a step).
    private val undone = ArrayDeque<NotesModel>()
    private val redone = ArrayDeque<NotesModel>()
    private var lastEditAt = 0L

    init {
        open(markdown)
    }

    /** The number of the last edit sent: a [model] with a lower [NotesModel.seq] is out of date. */
    val latest: Int get() = sent.get()

    private fun open(markdown: String) {
        val seq = sent.incrementAndGet()
        executor.execute {
            val m = NotesModel.parseOpen(core.open(markdown), markdown).copy(seq = seq)
            last = m
            undone.clear()
            redone.clear()
            lastEditAt = 0L
            publish(m, seq, edited = false)
        }
    }

    /** The note changed from outside (not by an edit here): reads it anew unless it is what this editor already has. */
    fun reload(markdown: String, exactly: Boolean = false) {
        // (A reload of what this editor has reported lately is an echo, late or not; [exactly]: the
        // owner knows its echoes, and an older text of this editor's is news too.)
        if (if (exactly) markdown == known.last() else markdown in known) return
        known.clear()
        known.add(markdown)
        lastPath = null
        open(markdown)
    }

    /**
     * An edit in the row at [path], typed in a field that showed the model numbered [basis] (a
     * field that hasn't taken the newest answer yet shows an older one).
     */
    fun send(path: List<Int>, op: EditOp, basis: Int = Int.MAX_VALUE) {
        val seq = sent.incrementAndGet()
        val sameRow = path == lastPath
        lastPath = path
        val at0 = now()
        executor.execute {
            val before = last ?: return@execute
            // The edits before this one may have moved the caret away from the row this field is for
            // (Enter, an input rule, a join): what is typed in a field that hasn't caught up with that
            // goes where the caret is. Not when the user went to another row, and not a tick or the link
            // menu's edits (they are the link's, wherever the caret is).
            val caret = before.caret
            val atItsRow = op is EditOp.ToggleCheck || op is EditOp.SetLink || op is EditOp.Unlink || op is EditOp.Cells
            // A Backspace right after an input rule, typed in the text from before it, is made before
            // the caret the rule left (the rule's undo reads it there), in the row too.
            val deletes = op == EditOp.Backspace || op is EditOp.Replace && op.text.isEmpty()
            val afterRule = caret?.undo != null && deletes
            val moved = !atItsRow && sameRow && basis < before.seq && caret != null && (caret.path != path || afterRule)
            var at = path
            var edit = op
            var refused = false
            // A range of cells is the core's: its keys are made at its head, wherever the focus has got to.
            val inRange = caret?.cells != null && (op is EditOp.Cells && op !is EditOp.DragCells || op == EditOp.Backspace || op is EditOp.ToggleMark)
            if (inRange && caret != null) {
                at = caret.path
                if (op is EditOp.SelectCells) edit = op.copy(offset = caret.offset)
            } else if (moved && caret != null) {
                val target = before.rows.firstOrNull { it.path == caret.path }
                if (target == null) refused = true else {
                    at = caret.path
                    edit = op.atCaret(caret.offset, target.text, caret.anchor)
                }
            }
            val stored = caret?.takeIf { it.path == at }?.stored
            // A table the last answer selected whole stays selected for the next key in its row.
            val table = caret?.takeIf { it.path == at }?.table == true
            val cells = caret?.takeIf { it.path == at }?.cells
            // So is a picture the last answer selected as a node (the core reads it only where it still is).
            val node = caret?.takeIf { it.path == at }?.nodeAnchor
            // And the input rule it ran, which the core undoes when this edit is a Backspace right after it.
            val undo = caret?.takeIf { it.path == at }?.undo
            // A key on it (an arrow, Enter, a paste, a cut, a tick) is made where the core selected it; a
            // replace says its own range.
            val offset = if (node != null && caret != null && edit !is EditOp.Replace && edit !is EditOp.SetLink && edit !is EditOp.Unlink) caret.offset else edit.offset
            val m = try {
                if (refused) error("no row at the caret")
                val answer = NotesModel.parseEdit(core.edit(before.doc, caretJson(at, offset, stored, table, cells, node, undo), edit.toJson()), seq)
                // An arrow key only moves: the note stays as it was written, not as the core would write it.
                if (answer.doc == before.doc) answer.copy(markdown = before.markdown) else answer
            } catch (e: Exception) {
                // A refused edit: show the document as it was, so the fields drop what was typed.
                before.copy(seq = seq)
            }
            if (m.doc != before.doc) remember(before, at, at0)
            last = m
            publish(m, seq, edited = true)
        }
    }

    /**
     * A copy (or, [cut], a cut) of the range of table cells the core selected, or of the picture it
     * selected as a node: [onText] hears the text for the clipboard and, for cells, the HTML table
     * to put beside it (on the main thread), then a cut empties the cells (deletes the picture).
     * Nothing without either.
     */
    fun copyCells(cut: Boolean, onText: (String, String?) -> Unit) {
        executor.execute {
            val m = last ?: return@execute
            val caret = m.caret?.takeIf { it.cells != null || it.nodeAnchor != null } ?: return@execute
            val text = try {
                core.copy(m.doc, caretJson(caret))
            } catch (e: Exception) {
                null
            } ?: return@execute
            val html = if (caret.cells == null) null else try {
                core.copyHtml(m.doc, caretJson(caret))
            } catch (e: Exception) {
                null
            }
            // A cut empties the cells only once their text is on its way to the clipboard.
            main {
                onText(text, html)
                if (cut) send(caret.path, EditOp.Cut)
            }
        }
    }

    /**
     * The range of table cells (or the picture selected as a node) is left without an edit (the user
     * put the caret somewhere else): it isn't drawn any more, and the next keys are the text's. An
     * input rule the last edit ran is no longer undone by Backspace, and the marks for what is typed
     * next go (the web forgets both when the selection changes).
     */
    fun dropCells() {
        val seq = sent.get()
        executor.execute {
            val m = last ?: return@execute
            if (m.cells == null && m.caret?.cells == null && m.caret?.node != true && m.caret?.undo == null && m.caret?.stored == null) return@execute
            val dropped = m.copy(caret = m.caret?.copy(cells = null, node = false, undo = null, stored = null), cells = null)
            last = dropped
            publish(dropped, seq, edited = false)
        }
    }

    // The core's thread: an edit at [at] changed [before]; a new step unless it continues the last one.
    private fun remember(before: NotesModel, at: List<Int>, time: Long) {
        val continues = lastEditAt != 0L && time - lastEditAt < GROUP_MS && before.caret?.path == at
        if (!continues || undone.isEmpty()) {
            undone.addLast(before)
            while (undone.size > DEPTH) undone.removeFirst()
        }
        redone.clear()
        lastEditAt = time
    }

    /** Undoes the last step (Ctrl+Z); nothing when there is none. */
    fun undo() = step(undone, redone)

    /** Redoes the last step undone (Ctrl+Shift+Z, Ctrl+Y); nothing when there is none. */
    fun redo() = step(redone, undone)

    private fun step(from: ArrayDeque<NotesModel>, to: ArrayDeque<NotesModel>) {
        val seq = sent.incrementAndGet()
        lastPath = null
        executor.execute {
            val current = last ?: return@execute
            val target = from.removeLastOrNull()
            // (Backspace after an undo or a redo undoes no input rule: the web's editor forgets it.)
            val m = if (target == null) current.copy(seq = seq) else {
                to.addLast(current)
                target.copy(seq = seq, caret = target.caret?.copy(undo = null))
            }
            lastEditAt = 0L
            last = m
            publish(m, seq, edited = true)
        }
    }

    private fun publish(m: NotesModel, seq: Int, edited: Boolean) {
        main {
            answered = seq
            if (seq != sent.get()) return@main
            _model.value = m
            if (edited && m.markdown != known.last()) {
                known.add(m.markdown)
                while (known.size > KNOWN) known.removeFirst()
                onChange(m.markdown)
            }
        }
    }

    private companion object {
        const val KNOWN = 16

        /** `prosemirror-history`'s `newGroupDelay`. */
        const val GROUP_MS = 500L

        /** `prosemirror-history`'s `depth`. */
        const val DEPTH = 100
    }

    /**
     * Waits until every edit has been answered and published ([onChange] called for it), the ones
     * sent while it waits too: a new task's card reads its notes as typed when it's added. At once
     * once closed. (An answer a newer edit overtook isn't published, so waiting for it isn't enough.)
     */
    suspend fun settled() {
        if (answered == sent.get()) return
        do {
            val waited = sent.get()
            suspendCancellableCoroutine { c ->
                try {
                    executor.execute { main { if (c.isActive) c.resume(Unit) } }
                } catch (_: java.util.concurrent.RejectedExecutionException) {
                    c.resume(Unit)
                }
            }
        } while (waited != sent.get())
    }

    /** Stops the thread. */
    fun close() {
        executor.shutdown()
    }
}
