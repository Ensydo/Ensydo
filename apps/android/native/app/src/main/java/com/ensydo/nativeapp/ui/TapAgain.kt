package com.ensydo.nativeapp.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * A tap on the bar's place that's already open: away from where its page starts it goes back there,
 * and once there (or on the way) it does what [next] does.
 */
class TapAgain(private val scope: CoroutineScope, private val next: () -> Unit) {
    /** Whether the page on screen is away from where it starts, and the way back; the page sets both. */
    var away: () -> Boolean = { false }
    var back: suspend () -> Unit = {}

    private var going: Job? = null

    fun tap() {
        if (going?.isActive != true && away()) going = scope.launch { back() } else next()
    }
}

/** The page is [list]: back to its top, after [first]; [more]: something else on it is away too, which [then] brings back. */
@Composable
internal fun BackToTop(again: TapAgain, list: LazyListState, first: () -> Unit = {}, more: () -> Boolean = { false }, then: suspend () -> Unit = {}) {
    val reduced = LocalMotion.current.reduced
    SideEffect {
        again.away = { list.canScrollBackward || more() }
        again.back = {
            first()
            if (reduced) list.scrollToItem(0) else list.animateScrollToItem(0)
            then()
        }
    }
}
