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
import androidx.compose.runtime.mutableStateOf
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A card over the page pulled down to close: it follows the finger, the veil fading with it, and let
 * go it settles as the bar's cards do ([BarCardState.release]): closed, or back up.
 */
@Stable
internal class SwipeDown(private val scope: CoroutineScope) {
    /** How far down the finger has it, in px. */
    private var pulled by mutableFloatStateOf(0f)

    /** Leaving: how much of [way] it's down, 1 out of sight. A share, as [way] grows when the keyboard goes with it. */
    private var gone by mutableFloatStateOf(0f)

    /** How far it goes until it's out of sight, in px. */
    var way by mutableFloatStateOf(0f)

    /** How far down it is, in px. */
    val y: Float get() = if (leaving) gone * way else pulled

    /** A finger is down on it. */
    var finger = false
        private set

    /** A pen is on it or just was: writing with it takes the keyboard away. */
    var pen = false
        private set
    private var held = false

    /** The system took the last finger (its way home, its Back): that's not letting go. */
    private var taken = false
    private var leaving by mutableStateOf(false)
    private var job: Job? = null
    private var penGone: Job? = null

    /** What's left of the veil. */
    val veil: Float get() = if (way > 0f) (1f - y / way).coerceIn(0f, 1f) else 1f

    /** A finger's move (px, + down); returns what the card used. */
    fun drag(dy: Float): Float {
        if (leaving) return 0f
        val used = (pulled + dy).coerceIn(0f, way.coerceAtLeast(pulled)) - pulled
        if (used == 0f) return 0f
        job?.cancel()
        held = true
        pulled += used
        return used
    }

    /** Let go ([v] in px/ms, + down): [leave] runs as it goes, [gone] once it's out of sight. False: it isn't pulled (any more), so the speed is the list's. */
    fun release(v: Float, density: Float, motion: Motion, leave: () -> Unit, gone: () -> Unit): Boolean {
        if (!held || leaving) return false
        held = false
        if (pulled == 0f) return false
        // (A cancel reaches the scrollers inside first, the finger still down here; lifting one comes here first.)
        val to = if (taken || finger) 0f else settlePoint(pulled, v, listOf(0f, way), density)
        val spec = motion.tween<Float>(settleMs(to - pulled, v, density), easing = Ease.Menu)
        if (to > 0f) {
            this.gone = pulled / way
            leaving = true
            leave()
        }
        job = scope.launch {
            if (to > 0f) {
                animate(this@SwipeDown.gone, 1f, animationSpec = spec) { at, _ -> this@SwipeDown.gone = at }
                gone()
            } else {
                animate(pulled, 0f, animationSpec = spec) { at, _ -> pulled = at }
            }
        }
        return true
    }

    internal fun touched(pen: Boolean) {
        finger = true
        taken = false
        penGone?.cancel()
        this.pen = pen
    }

    /** The last finger is up. A scroller that went meanwhile (its results did) can't say so: [settle] does. */
    internal fun lifted(taken: Boolean, settle: () -> Unit) {
        finger = false
        this.taken = taken
        if (pen) penGone = scope.launch {
            delay(KEYBOARD_CALM_MS)
            pen = false
        }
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
    // (Closing already, a result tapped with another finger: that one goes on.)
    val release by rememberUpdatedState { v: Float -> on && swipe.release(v, density, motion, leave, gone) }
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
                var taken = true
                try {
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        // A cancel comes already consumed; a finger lifted doesn't, this early.
                        taken = event.changes.any { it.isConsumed }
                    } while (event.changes.any { it.pressed })
                } finally {
                    swipe.lifted(taken) { release(0f) }
                }
            }
        }
        .nestedScroll(connection)
        .draggable(rememberDraggableState { swipe.drag(it) }, Orientation.Vertical, enabled = enabled, onDragStopped = { release(it / 1000f) })
}
