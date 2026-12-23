package com.ensydo.nativeapp.screens.bins

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The Trash's Delete forever and Leave on their way, as the web's `purge` and `leaveTrashed`:
 * hidden from the Trash while their toast shows and their write runs, each sent once, and
 * back in the Trash when the write failed. A write that ended can be sent again (a list left
 * twice in one session).
 */
class Purges {
    private val _hidden = MutableStateFlow<Set<String>>(emptySet())

    /** What the Trash doesn't show. */
    val hidden: StateFlow<Set<String>> = _hidden.asStateFlow()

    /** What was sent and hasn't ended (the core's thread ends them). */
    private val sent = mutableSetOf<String>()

    /** [id]'s toast shows: hidden from now on. */
    fun hide(id: String) = _hidden.update { it + id }

    /** [id]'s Undo: it stays in the Trash. */
    fun keep(id: String) = _hidden.update { it - id }

    /** Whether [id] goes out now: hidden (no Undo took it back) and not on its way already. */
    @Synchronized
    fun send(id: String): Boolean = id in _hidden.value && sent.add(id)

    /**
     * The writes of [ids] ended: those of them that were on their way are no longer hidden (one
     * that worked is gone from the Trash's screen, one that failed shows there again) and can go
     * again.
     */
    @Synchronized
    fun ended(ids: Collection<String>) {
        val mine = ids.filter(sent::remove)
        if (mine.isNotEmpty()) _hidden.update { it - mine.toSet() }
    }
}
