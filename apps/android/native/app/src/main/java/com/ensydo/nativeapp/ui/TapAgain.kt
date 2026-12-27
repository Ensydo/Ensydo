package com.ensydo.nativeapp.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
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

    /** The list that scrolls inside the page (a board's column in view); null: none does. */
    var inner: () -> LazyListState? = { null }

    fun tap() {
        if (going?.isActive != true && away()) going = scope.launch { back() } else next()
    }
}

/** The tap of the place this page is part of ([rememberPlaceAgain]); null: the page has it to itself ([Page]). */
val LocalTapAgain = staticCompositionLocalOf<TapAgain?> { null }

/**
 * What the bar does when the place of the page on screen is tapped again: this. A [Page] by itself
 * goes back to its top, nothing to do for it; a place that has more to show (Upcoming's views)
 * takes one of its own with what comes [next] once it's at its top, gives it to its pages as
 * [LocalTapAgain], and each of them says where its top is ([BackToTop]).
 */
// @feature:views.phone-bar
@Composable
fun rememberPlaceAgain(ui: Chrome, next: () -> Unit = {}): TapAgain {
    val scope = rememberCoroutineScope()
    val then by rememberUpdatedState(next)
    val again = remember(scope) { TapAgain(scope) { then() } }
    DisposableEffect(ui, again) {
        ui.placeAgain = again
        again.inner = { ui.boardList?.invoke() }
        onDispose { if (ui.placeAgain === again) ui.placeAgain = null }
    }
    return again
}

/** The page is [list]: back to its top, after [first]; [more]: something else on it is away too, which [then] brings back. */
@Composable
internal fun BackToTop(again: TapAgain, list: LazyListState, first: () -> Unit = {}, more: () -> Boolean = { false }, then: suspend () -> Unit = {}) {
    val reduced = LocalMotion.current.reduced
    SideEffect {
        again.away = { list.canScrollBackward || again.inner()?.canScrollBackward == true || more() }
        again.back = {
            first()
            for (l in listOfNotNull(again.inner(), list)) if (l.canScrollBackward) {
                if (reduced) l.scrollToItem(0) else l.animateScrollToItem(0)
            }
            then()
        }
    }
}
