package com.ensydo.nativeapp.ui

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A change that waits for its animation: [now] makes it, once, and the app being left makes it at
 * once. Animations stand still then, and Android may end the app before it's opened again (8nq2R9Xq).
 */
internal class OnceOrLeft(private val lifecycle: Lifecycle, private val change: () -> Unit) {
    private var made = false
    private val left = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) now() }

    init {
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) lifecycle.addObserver(left) else now()
    }

    fun now() {
        if (forget()) change()
    }

    /** Someone else makes it; whether it was still to be made. */
    fun forget(): Boolean {
        if (made) return false
        made = true
        lifecycle.removeObserver(left)
        return true
    }
}

/**
 * Ticks a task off from its card, which has just closed: its row on the page does it with the full
 * animation [wait] later. Without a row there (opened from a link, or scrolled away) it's just done.
 */
internal fun Chrome.checkOffInRow(id: String, scope: CoroutineScope, lifecycle: Lifecycle, wait: Long, done: (String) -> Unit) {
    val tick = OnceOrLeft(lifecycle) { done(id) }
    scope.launch {
        delay(wait)
        if (id in rowBounds) {
            if (tick.forget()) checkOff = id
        } else {
            tick.now()
        }
    }
}
