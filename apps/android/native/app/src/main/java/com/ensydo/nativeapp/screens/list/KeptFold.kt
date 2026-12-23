package com.ensydo.nativeapp.screens.list

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * A block a page folds, kept under [key] in this device's folded keys ([ListStore.folded], the
 * web's `lists.collapsed`, as Today's `habits:today`): read once off the main thread, written there
 * on each [toggle]. With no [store] (previews, tests) it's only this page's.
 */
class KeptFold(private val store: ListStore?, private val key: String, private val scope: CoroutineScope, io: CoroutineDispatcher) {
    // One at a time, in order: the read before any write, each write after the one before.
    private val io = io.limitedParallelism(1)
    private val _folded = MutableStateFlow(false)

    /** Whether it's folded. */
    val folded: StateFlow<Boolean> = _folded.asStateFlow()

    // Toggled before the read came back: the tap wins over what was kept.
    @Volatile private var touched = false

    init {
        if (store != null) {
            scope.launch(io) {
                val kept = key in store.folded()
                // (Not set if a tap came in between: it changed the value from false.)
                if (!touched) _folded.compareAndSet(false, kept)
            }
        }
    }

    /** Folds it, or unfolds it. */
    fun toggle() {
        touched = true
        val on = !_folded.value
        _folded.value = on
        store?.let { s -> scope.launch(io) { s.setFolded(key, on) } }
    }
}
