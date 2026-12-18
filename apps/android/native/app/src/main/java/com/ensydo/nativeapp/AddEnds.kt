package com.ensydo.nativeapp

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first

/**
 * The ends of the core's adds, matched to the adds sent: the core runs them first in first out
 * (crates/ensydo-core/src/features/add.rs), so the n-th add to end is the n-th sent. A new task's
 * card waits for its own add's end ([next]) and closes into that task's row, never into one an
 * earlier add made late. Main thread only.
 */
class AddEnds {
    private var sent = 0L
    private var ended = 0L
    private val ends = MutableSharedFlow<Pair<Long, String?>>(extraBufferCapacity = 16)

    /** An add was sent to the core. */
    fun sent() {
        sent++
    }

    /** An add ended: with the new task's id, or none (it failed). */
    fun ended(id: String?) {
        ended++
        ends.tryEmit(ended to id)
    }

    /**
     * The id of the add sent next (called before it's sent; it suspends until that one ends), or
     * null when it failed.
     */
    suspend fun next(): String? {
        val mine = sent + 1
        return ends.first { it.first == mine }.second
    }
}
