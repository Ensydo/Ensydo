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

    /** The toast of [ids] shows: hidden from now on. */
    fun hide(ids: Collection<String>) = _hidden.update { it + ids }

    /** The Undo of [ids]: they stay in the Trash. */
    fun keep(ids: Collection<String>) = _hidden.update { it - ids.toSet() }

    /** [id] is restored: it's no longer deleted or left once its toast goes, unless that's on its way already. */
    @Synchronized
    fun restored(id: String) {
        if (id !in sent) _hidden.update { it - id }
    }

    /** The store closes: what a toast still held back was never sent, and shows again at the next log-in. */
    @Synchronized
    fun clear() {
        sent.clear()
        _hidden.value = emptySet()
    }

    /** Those of [ids] that go out now: hidden (no Undo took them back) and not on their way already. */
    @Synchronized
    fun send(ids: Collection<String>): List<String> = ids.filter { it in _hidden.value && sent.add(it) }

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
