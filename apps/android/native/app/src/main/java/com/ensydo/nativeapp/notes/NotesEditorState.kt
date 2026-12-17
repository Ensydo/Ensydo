package com.ensydo.nativeapp.notes

import android.os.Handler
import android.os.Looper
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.flow.MutableStateFlow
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
 * ([atCaret]): a keystroke typed after Enter lands in the new row.
 *
 * [onChange] hears the Markdown after an edit, never on opening, and only when it differs from
 * the last one it heard (or the note given). It runs where [main] posts to. [reload] ignores a
 * Markdown this editor has heard or been given since it opened.
 */
class NotesEditorState(
    private val core: NotesCore,
    markdown: String,
    private val onChange: (String) -> Unit,
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-notes") },
    private val main: (Runnable) -> Unit = Handler(Looper.getMainLooper())::post,
) {
    private val sent = AtomicInteger(0)
    private val _model = MutableStateFlow<NotesModel?>(null)

    /** The note to draw; null until the core opened it. */
    val model: StateFlow<NotesModel?> = _model

    // Main thread: the Markdown the owner has (given, or heard from here) since the note was opened, newest last.
    private val known = ArrayDeque<String>().apply { add(markdown) }

    // Main thread: the row the last edit was sent in.
    private var lastPath: List<Int>? = null

    // The core's thread: the last answer, the document the next edit builds on.
    private var last: NotesModel? = null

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
            publish(m, seq, edited = false)
        }
    }

    /** The note changed from outside (not by an edit here): reads it anew unless it is what this editor already has. */
    fun reload(markdown: String) {
        // (A reload of what this editor has reported lately is an echo, late or not.)
        if (markdown in known) return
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
        executor.execute {
            val before = last ?: return@execute
            // The edits before this one may have moved the caret away from the row this field is for
            // (Enter, an input rule, a join): what is typed in a field that hasn't caught up with that
            // goes where the caret is. Not when the user went to another row, and not a tick or the link
            // menu's edits (they are the link's, wherever the caret is).
            val caret = before.caret
            val atItsRow = op is EditOp.ToggleCheck || op is EditOp.SetLink || op is EditOp.Unlink
            val moved = !atItsRow && sameRow && basis < before.seq && caret != null && caret.path != path
            var at = path
            var edit = op
            var refused = false
            if (moved && caret != null) {
                val target = before.rows.firstOrNull { it.path == caret.path }
                if (target == null) refused = true else {
                    at = caret.path
                    edit = op.atCaret(caret.offset, target.text, caret.anchor)
                }
            }
            val stored = caret?.takeIf { it.path == at }?.stored
            // A table the last answer selected whole stays selected for the next key in its row.
            val table = caret?.takeIf { it.path == at }?.table == true
            val m = try {
                if (refused) error("no row at the caret")
                NotesModel.parseEdit(core.edit(before.doc, caretJson(at, edit.offset, stored, table), edit.toJson()), seq)
            } catch (e: Exception) {
                // A refused edit: show the document as it was, so the fields drop what was typed.
                before.copy(seq = seq)
            }
            last = m
            publish(m, seq, edited = true)
        }
    }

    private fun publish(m: NotesModel, seq: Int, edited: Boolean) {
        main {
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
    }

    /** Stops the thread. */
    fun close() {
        executor.shutdown()
    }
}
