package com.ensydo.nativeapp.notes

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

/** The web's editor waits 300 ms. */
private const val NOTES_SAVE_DELAY_MS = 300L

/**
 * A stored note being written in a [NotesEditor] (a task's notes, a list's description): what the
 * editor is given, and what's typed until it's saved. A change from elsewhere (another device)
 * waits while the note is written in, as in the web's MarkdownEditor: it's shown once the editor
 * has lost the focus with nothing typed since, and what's typed after it replaces it.
 */
internal class NotesDraft {
    /** Typed and not saved yet. */
    var pending by mutableStateOf<String?>(null)
        private set

    /** The editor has the focus, or what was typed in it is still on its way ([NotesEditor]'s `onWriting`). */
    var writing by mutableStateOf(false)

    /** The Markdown for the editor; null until there is one. A new [revision] of it replaces what the editor holds. */
    var shown: String? = null
        private set
    var revision = 0
        private set

    /** What the editor holds: the last typed, else [shown]. */
    var latest: String? = null
        private set

    // What was saved from here: the core echoes each back, however late, and an echo must not
    // reopen the note over what was typed since.
    private val saved = HashSet<String>()

    // The stored note as last given, and the one that what was typed since replaces.
    private var stored: String? = null
    private var replaced: String? = null

    // Handed over ([handOver]) in this mode: the note is the core's again once the mode changes.
    private var mode: Any? = null
    private var handed = false

    // Off the screen: what still comes from the editor's thread is saved at once.
    private var gone: ((String) -> Unit)? = null

    /** Whether something was written here since the last change from elsewhere. */
    val wrote: Boolean get() = pending != null || saved.isNotEmpty()

    private val news: String? get() = stored?.takeIf { it != latest && it != replaced && it !in saved }

    /**
     * The stored note, in each composition: a change from elsewhere goes into [shown] unless it has
     * to wait. [mode]: what an action the note was handed over for changes (the checklist, on or
     * off); once it has, the note that comes with it is shown, whatever was typed or saved before.
     */
    fun take(markdown: String, mode: Any? = null) {
        if (handed && mode != this.mode) {
            handed = false
            replaced = null
            saved.clear()
        } else if (markdown != replaced) {
            replaced = null
        }
        this.mode = mode
        stored = markdown
        if (writing || pending != null) return
        val md = news ?: return
        saved.clear()
        shown = md
        latest = md
        revision++
    }

    fun typed(markdown: String) {
        latest = markdown
        replaced = stored
        handed = false
        val save = gone
        if (save != null) save(markdown) else pending = markdown
    }

    /** What's typed and not saved yet, now to be saved: it replaces what's stored, a change that waits included. */
    fun flush(): String? = pending?.also {
        pending = null
        saved.add(it)
        replaced = stored
    }

    /** The note leaves the screen: saves what's typed, and what the editor still answers. */
    fun leave(save: (String) -> Unit) {
        flush()?.let(save)
        gone = save
    }

    /** A new editor is built for the note: it opens with what the last one held. */
    fun reopen() {
        shown = latest
    }

    /** The note as it is now, for an action that rewrites it (see [take]'s mode): a change that waits, when nothing was typed since. */
    fun handOver(): String {
        val md = (if (pending == null) news else null) ?: latest ?: ""
        pending = null
        saved.clear()
        replaced = stored
        handed = true
        return md
    }
}

/** Saves what's typed in [draft] once typing pauses, and when it leaves the screen: the last change is never lost and a keystroke isn't a record. */
@Composable
internal fun SaveNotes(draft: NotesDraft, save: (String) -> Unit) {
    val now by rememberUpdatedState(save)
    LaunchedEffect(draft, draft.pending) {
        if (draft.pending != null) {
            delay(NOTES_SAVE_DELAY_MS)
            draft.flush()?.let(now)
        }
    }
    DisposableEffect(draft) { onDispose { draft.leave(now) } }
}
