package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** How long typing pauses before the title is saved (the web's `SAVE_DELAY_MS`). */
internal const val TITLE_SAVE_MS = 300L

/**
 * The title as it's typed on a task's card. It follows the task: a new name from elsewhere (another
 * device, someone the list is shared with) shows at once, unless something is typed here that isn't
 * saved yet; then what's typed stays and is saved over it (the last write wins, as in the web's
 * `edit-buffer.svelte.ts`). It kept the name the card was opened with, and saving wrote that one
 * back over theirs.
 */
internal class TitleDraft(stored: String?, text: String = "") {
    /** What the field shows. */
    var text by mutableStateOf(stored ?: text)

    /** The task's title as last heard of or saved from here; null: a new task's card. */
    var stored by mutableStateOf(stored)
        private set

    /** The title the core last gave: only a change is news, not what a save from here hasn't reached yet. */
    private var heard = stored

    // Saved from here and not come back from the core yet, oldest first: one coming back late is no
    // news, and must not replace what was typed since (nor eat the space just typed).
    private val saves = ArrayDeque<String>()

    private val typed: Boolean get() = text.trim() != stored?.trim()

    /** The task's title from the core's card. */
    fun take(title: String) {
        if (title == heard) return
        heard = title
        val echo = saves.indexOf(title.trim())
        if (echo >= 0) {
            repeat(echo + 1) { saves.removeFirst() }
            return
        }
        // Theirs came in between: a save of ours that comes back after it is the newer one.
        saves.clear()
        if (!typed) text = title
        stored = title
    }

    /** What to save, and the title it replaces; null when nothing changed, or it was emptied (the task keeps its title). */
    fun flush(): Pair<String, String>? {
        val was = stored ?: return null
        val now = text.trim()
        if (now.isEmpty() || !typed) return null
        stored = now
        saves += now
        return now to was
    }
}
