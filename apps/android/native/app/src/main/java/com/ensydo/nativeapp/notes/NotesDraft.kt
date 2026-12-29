package com.ensydo.nativeapp.notes

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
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
 * has lost the focus with nothing typed since, and what's typed after it is merged with it ([flush]).
 */
internal class NotesDraft {
    /** Typed and not saved yet. */
    var pending by mutableStateOf<String?>(null)
        private set

    /** The editor has the focus, or what was typed in it is still on its way ([NotesEditor]'s `onWriting`). */
    var writing by mutableStateOf(false)

    // (The card composes on this one alone, not on every letter in [pending].)
    private val busy by derivedStateOf { writing || pending != null }

    /** The Markdown for the editor; null until there is one. A new [revision] of it replaces what the editor holds. */
    var shown: String? = null
        private set
    var revision = 0
        private set

    /** What the editor holds: the last typed, else [shown]. */
    var latest: String? = null
        private set

    // What was saved from here and not echoed yet, oldest first: the core echoes each back, however
    // late (or only a later one), and an echo must not reopen the note over what was typed since.
    // Once echoed, the same text is news again: another device may go back to it.
    private val saved = ArrayDeque<String>()

    // The stored note as last given, whether it's such an echo, and the one that what was typed since replaces.
    private var stored: String? = null
    private var echo = false
    private var replaced: String? = null

    // [replaced] as it was before what's typed now: that again if it comes to nothing ([flush]).
    private var replacedBefore: String? = null

    // Handed over ([handOver]) in this mode: the note is the core's again once the mode changes.
    private var mode: Any? = null
    private var handed = false

    // Off the screen: what still comes from the editor's thread is saved at once.
    private var gone: ((String) -> Unit)? = null

    /**
     * The note as this side last knew it: given to the editor, or saved from here. A change from
     * elsewhere that waits isn't it. [from] is what it was before the last save.
     */
    private var base: String? = null

    /** What the note was, as this side knew it, before the text just saved ([flush], or a save after [leave]); null when not known. */
    var from: String? = null
        private set

    /** Whether something was written here since the last change from elsewhere. */
    var wrote = false
        private set

    private val news: String? get() = stored?.takeIf { it != latest && it != replaced && !echo }

    /**
     * The stored note, in each composition: a change from elsewhere goes into [shown] unless it has
     * to wait. [mode]: what an action the note was handed over for changes (the checklist, on or
     * off); once it has, the note that comes with it is shown at once, whatever was typed or saved before.
     */
    fun take(markdown: String, mode: Any? = null) {
        val answered = handed && mode != this.mode
        if (answered) {
            handed = false
            replaced = null
            pending = null
            saved.clear()
            echo = false
        } else {
            if (markdown != replaced) replaced = null
            if (markdown != stored) {
                val i = saved.indexOf(markdown)
                echo = i >= 0
                repeat(i + 1) { saved.removeFirst() }
            }
        }
        this.mode = mode
        stored = markdown
        if (!answered && busy) return
        val md = news ?: return
        saved.clear()
        wrote = false
        shown = md
        latest = md
        base = md
        revision++
    }

    /**
     * Typed in the editor. Handed over, it only counts if no answer comes before it's saved ([flush]):
     * written over the answer, it would take back what the core made of the note (a checklist's
     * lines, joined into it and deleted).
     */
    fun typed(markdown: String) {
        latest = markdown
        if (pending == null) replacedBefore = replaced
        replaced = stored
        wrote = true
        val save = gone
        if (save != null) {
            from = base
            base = markdown
            save(markdown)
        } else {
            pending = markdown
        }
    }

    /**
     * What's typed and not saved yet, now to be saved, typed over [from]: with that the
     * lines of a change that waits stay (the core merges the two).
     * Nothing while the note is handed over: the answer comes first ([typed]). Nor when it's what
     * was there before (typed and taken back): a change that waited is then shown.
     */
    fun flush(): String? {
        val typed = pending?.takeUnless { handed } ?: return null
        pending = null
        if (typed == base) {
            replaced = replacedBefore
            return null
        }
        saved.addLast(typed)
        replaced = stored
        from = base
        base = typed
        return typed
    }

    /** The note was handed over and typing has paused since, but nothing came back (a refused change): what's typed counts again. */
    fun unanswered() {
        handed = false
    }

    /** The note leaves the screen: saves what's typed, and what the editor still answers. */
    fun leave(save: (String) -> Unit) {
        // Handed over and not answered yet: the answer is the note, nothing goes over it ([typed]).
        if (handed) {
            pending = null
            gone = {}
            return
        }
        flush()?.let(save)
        gone = save
    }

    /** A new editor is built for the note: it opens with what the last one held. */
    fun reopen() {
        shown = latest
    }

    /**
     * Starts again from [markdown] (a new task's card filled with what was kept, or emptied),
     * whatever the editor held or was typed: nothing of it waits or is saved.
     */
    // @feature:tasks.draft-kept
    fun restart(markdown: String) {
        pending = null
        saved.clear()
        stored = null
        replaced = null
        echo = false
        handed = false
        wrote = false
        shown = markdown
        latest = markdown
        base = markdown
        from = null
        revision++
    }

    /** The note as it is now, for an action that rewrites it (see [take]'s mode): a change that waits, when nothing was typed since. [from] is what it was written over. */
    fun handOver(): String {
        val waits = if (pending == null) news else null
        val md = waits ?: latest ?: ""
        from = waits ?: base
        pending = null
        saved.clear()
        replaced = stored
        handed = true
        base = md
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
            draft.unanswered()
            draft.flush()?.let(now)
        }
    }
    DisposableEffect(draft) { onDispose { draft.leave(now) } }
}
