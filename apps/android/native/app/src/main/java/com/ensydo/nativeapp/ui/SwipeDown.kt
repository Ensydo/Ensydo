package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Velocity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * A card over the page pulled down to close: it follows the finger, the veil fading with it, and let
 * go it settles as the bar's cards do ([BarCardState.release]): closed, or back up.
 */
@Stable
internal class SwipeDown(private val scope: CoroutineScope) {
    /** How far down it is, in px. */
    var y by mutableFloatStateOf(0f)
        private set

    /** How far it goes until it's out of sight, in px. */
    var way by mutableFloatStateOf(0f)

    /** A finger is down on it. */
    var finger = false
        private set

    /** The last touch was a pen's: writing with it takes the keyboard away. */
    var pen = false
        private set
    private var held = false
    private var leaving = false
    private var job: Job? = null

    /** What's left of the veil. */
    val veil: Float get() = if (way > 0f) (1f - y / way).coerceIn(0f, 1f) else 1f

    /** A finger's move (px, + down); returns what the card used. */
    fun drag(dy: Float): Float {
        if (leaving) return 0f
        val used = (y + dy).coerceIn(0f, way.coerceAtLeast(y)) - y
        if (used == 0f) return 0f
        job?.cancel()
        held = true
        y += used
        return used
    }

    /** Let go ([v] in px/ms, + down): [leave] runs as it goes, [gone] once it's out of sight. False: nothing had moved it. */
    fun release(v: Float, density: Float, motion: Motion, leave: () -> Unit, gone: () -> Unit): Boolean {
        if (!held || leaving) return false
        held = false
        val to = settlePoint(y, v, listOf(0f, way), density)
        val spec = motion.tween<Float>(settleMs(to - y, v, density), easing = Ease.Menu)
        leaving = to > 0f
        if (leaving) leave()
        job = scope.launch {
            animate(y, to, animationSpec = spec) { at, _ -> y = at }
            if (to > 0f) gone()
        }
        return true
    }

    internal fun touched(pen: Boolean) {
        finger = true
        this.pen = pen
    }

    /** The last finger is up. A scroller that went meanwhile (its results did) can't say so: [settle] does. */
    internal fun lifted(settle: () -> Unit) {
        finger = false
        scope.launch {
            repeat(2) { withFrameNanos {} }
            if (held && !finger) settle()
        }
    }
}

@Composable
internal fun rememberSwipeDown(): SwipeDown {
    val scope = rememberCoroutineScope()
    return remember { SwipeDown(scope) }
}

/**
 * Pulls [swipe] down from anywhere here: its scrollers once they're at their top, everything else
 * at once. Goes outside the layer that moves. Only while [enabled].
 */
@Composable
internal fun Modifier.swipeDown(swipe: SwipeDown, enabled: Boolean, leave: () -> Unit, gone: () -> Unit): Modifier {
    val density = LocalDensity.current.density
    val motion = LocalMotion.current
    val on by rememberUpdatedState(enabled)
    val release by rememberUpdatedState { v: Float -> swipe.release(v, density, motion, leave, gone) }
    val connection = remember(swipe) {
        object : NestedScrollConnection {
            // Only a finger moves it: TalkBack scrolls as "user input" too, and would leave it half way.
            private fun moves(source: NestedScrollSource) = on && source == NestedScrollSource.UserInput && swipe.finger

            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
                if (available.y < 0f && moves(source)) Offset(0f, swipe.drag(available.y)) else Offset.Zero

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (available.y > 0f && moves(source)) Offset(0f, swipe.drag(available.y)) else Offset.Zero

            override suspend fun onPreFling(available: Velocity): Velocity =
                if (release(available.y / 1000f)) available else Velocity.Zero
        }
    }
    return this
        .pointerInput(swipe) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                swipe.touched(pen = down.type == PointerType.Stylus)
                try {
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Final)
                    } while (event.changes.any { it.pressed })
                } finally {
                    swipe.lifted { release(0f) }
                }
            }
        }
        .nestedScroll(connection)
        .draggable(rememberDraggableState { swipe.drag(it) }, Orientation.Vertical, enabled = enabled, onDragStopped = { release(it / 1000f) })
}
