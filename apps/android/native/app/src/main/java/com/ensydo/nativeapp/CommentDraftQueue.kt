package com.ensydo.nativeapp

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The last comment draft typed, sent to the core ([send]: the screens' `commentDraft`) a moment
 * after the typing stops, or at once when it's sent or another task's is typed.
 */
class CommentDraftQueue(private val scope: CoroutineScope, private val send: (task: String, body: String) -> Unit) {
    private var job: Job? = null
    private var waiting: Pair<String, String>? = null

    /** Task [task]'s draft is now [body]; [now]: kept at once (its comment was sent). */
    fun keep(task: String, body: String, now: Boolean = false) {
        // Another task's waiting one goes first.
        waiting?.takeIf { it.first != task }?.let { send(it.first, it.second) }
        waiting = task to body
        job?.cancel()
        job = null
        if (now) {
            flush()
        } else {
            job = scope.launch {
                delay(WAIT_MS)
                job = null
                flush()
            }
        }
    }

    /** The one waiting goes to the core now. */
    fun flush() {
        job?.cancel()
        job = null
        val w = waiting ?: return
        waiting = null
        send(w.first, w.second)
    }

    /** The one waiting is dropped, not sent: the store it was for is cleared (a log-out). */
    fun drop() {
        job?.cancel()
        job = null
        waiting = null
    }

    companion object {
        /** How long the typing stops before the draft is kept. */
        const val WAIT_MS = 300L
    }
}
