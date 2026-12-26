package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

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

    private val typed: Boolean get() = text.trim() != stored?.trim()

    /** The task's title from the core's card. */
    fun take(title: String) {
        if (title == heard) return
        heard = title
        if (!typed) text = title
        stored = title
    }

    /** What to save, and the title it replaces; null when nothing changed, or it was emptied (the task keeps its title). */
    fun flush(): Pair<String, String>? {
        val was = stored ?: return null
        val now = text.trim()
        if (now.isEmpty() || !typed) return null
        stored = now
        return now to was
    }
}
