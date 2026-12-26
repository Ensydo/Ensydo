package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * A viewed file pulled up or down to close the viewer (the web's phone layout): what's shown
 * follows the finger, let go far or fast enough it closes, else it goes back. [y] is how far it's
 * pulled (px, + down), [height] the viewer's. A new pull mid-way back takes over from where it's
 * drawn ([grab]). UI state only: closing is the viewer's own close.
 *
 * No system gesture exclusion: the pull is vertical, so Android's Back gesture from the screen's
 * side edges (horizontal) stays the system's, and Back, predictive too, closes the viewer through
 * its dialog as before. The bottom edge's Home gesture never reaches the app.
 */
@Stable
internal class ViewerSwipe(private val scope: CoroutineScope) {
    var y by mutableFloatStateOf(0f)
        private set
    var height by mutableFloatStateOf(0f)
    private var back: Job? = null

    /** A finger takes it from where it's drawn: the way back stops. */
    fun grab() {
        back?.cancel()
        back = null
    }

    fun pull(dy: Float) {
        y += dy
    }

    /** Goes back to rest with [spec], starting at [velocity] (px/s). */
    fun goBack(spec: AnimationSpec<Float>, velocity: Float = 0f) {
        grab()
        if (y == 0f) return
        back = scope.launch { animate(y, 0f, velocity, spec) { v, _ -> y = v } }
    }

    /** A picture's backdrop as it's pulled (PhotoSwipe's): gone a third of the screen away. */
    val backdrop: Float get() = if (height <= 0f) 1f else (1f - abs(y) / (height / 3f)).coerceIn(0f, 1f)
}

@Composable
internal fun rememberViewerSwipe(): ViewerSwipe {
    val scope = rememberCoroutineScope()
    return remember(scope) { ViewerSwipe(scope) }
}

/**
 * A picture's pull to close: PhotoSwipe's vertical drag on the web (lib/viewer.ts). The picture
 * follows the finger at 0.6 of its way; let go, it closes when where it would coast to (its speed
 * projected at PhotoSwipe's 0.995 deceleration per ms) is past 0.4 of a third of the screen, the
 * way it's pulled; else it springs back (PhotoSwipe's spring: natural frequency 12/s, damping 0.82).
 */
internal object PictureSwipe {
    const val FOLLOW = 0.6f
    private const val CLOSE_RATIO = 0.4f
    private const val DECELERATION = 0.995f

    /** Whether a picture pulled [y] px, let go at [v] px/ms (+ down), closes a [height] px viewer. */
    fun closes(y: Float, v: Float, height: Float): Boolean {
        if (height <= 0f) return false
        val projected = (y + v * DECELERATION / (1 - DECELERATION)) / (height / 3f)
        return (y < 0f && projected < -CLOSE_RATIO) || (y > 0f && projected > CLOSE_RATIO)
    }

    /** The way back: PhotoSwipe's spring; with reduced motion at once. */
    fun back(motion: Motion): AnimationSpec<Float> = if (motion.reduced) snap() else spring(dampingRatio = 0.82f, stiffness = 144f)
}

/**
 * A PDF's pull to close: FileViewer.svelte's `swipeClose` on the web. Decided at the drag's first
 * move: only when the pages can't scroll that way any more (from their top down, from their end
 * up); with two fingers it goes back. It follows the finger; let go, a flick or a third of the way
 * closes it (`settleSheet`, [settlePoint]), else it glides back on the sheet's curve. Taken by the
 * system (its Back gesture), it goes back, never closes. Grabbed on its way back, the finger has
 * it until it's back at rest; past that the pages scroll if they can.
 */
@Composable
internal fun Modifier.pdfSwipe(swipe: ViewerSwipe, list: LazyListState, onClose: () -> Unit): Modifier {
    val density = LocalDensity.current.density
    val motion = LocalMotion.current
    val close by rememberUpdatedState(onClose)
    val connection = remember(swipe, list, density, motion) {
        object : NestedScrollConnection {
            /** This drag pulls the viewer: null until its first move decides. */
            var on: Boolean? = null
            var couldScrollBack = false
            var couldScrollOn = false
            /** This drag has pulled it (a fling will come to settle it). */
            var pulled = false
            /** A finger is down: a fling from the drag before is stale. */
            var down = false
            /** This drag was grabbed mid-way back. */
            var grabbed = false
            /** This drag was taken by the system: no close. */
            var cancelled = false

            fun start() {
                swipe.grab()
                couldScrollBack = list.canScrollBackward
                couldScrollOn = list.canScrollForward
                pulled = false
                down = true
                cancelled = false
                // Taken mid-way back: the finger has it at once.
                grabbed = swipe.y != 0f
                on = if (grabbed) true else null
            }

            fun secondFinger() {
                if (on == true) swipe.goBack(motion.tween(settleMs(abs(swipe.y), 0f, density), easing = Ease.Sheet))
                on = false
            }

            fun lifted(cancel: Boolean) {
                down = false
                cancelled = cancel
                // Not a pull (a tap mid-way back, a scroll) or taken by the system: whatever's left goes back.
                if ((cancel || on != true || !pulled) && swipe.y != 0f) swipe.goBack(motion.tween(settleMs(abs(swipe.y), 0f, density), easing = Ease.Sheet))
            }

            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                if (on == null && available.y != 0f) on = if (available.y > 0f) !couldScrollBack else !couldScrollOn
                if (on != true) return Offset.Zero
                pulled = true
                val to = swipe.y + available.y
                // Grabbed on its way back and pushed past rest: the pages take the rest if they can scroll that way.
                val scrolls = if (available.y > 0f) list.canScrollBackward else list.canScrollForward
                if (grabbed && swipe.y != 0f && to * swipe.y <= 0f && scrolls) {
                    val used = -swipe.y
                    swipe.pull(used)
                    on = false
                    return Offset(available.x, used)
                }
                swipe.pull(available.y)
                return available
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (on != true) return Velocity.Zero
                // A new finger already has it: this drag's settle is stale.
                if (down) return available
                on = null
                if (cancelled) {
                    swipe.goBack(motion.tween(settleMs(abs(swipe.y), 0f, density), easing = Ease.Sheet))
                    return available
                }
                val far = abs(swipe.y)
                val v = available.y / 1000f
                val away = if (swipe.y < 0f) -v else v
                if (swipe.height > 0f && settlePoint(far, away, listOf(0f, swipe.height), density) >= swipe.height) {
                    close()
                } else {
                    swipe.goBack(motion.tween(settleMs(far, v, density), easing = Ease.Sheet))
                }
                return available
            }
        }
    }
    return this
        .pointerInput(connection) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                connection.start()
                var e: PointerEvent
                do {
                    e = awaitPointerEvent(PointerEventPass.Initial)
                    if (e.changes.count { it.pressed } > 1 && connection.on != false) connection.secondFinger()
                } while (e.changes.any { it.pressed })
                // A cancel comes already consumed; a finger lifted doesn't, this early.
                connection.lifted(cancel = e.changes.any { it.isConsumed })
            }
        }
        .nestedScroll(connection)
}

/** TalkBack's way to the pull: a Close action on what's shown. */
internal fun Modifier.closeAction(label: String, onClose: () -> Unit): Modifier =
    semantics { customActions = listOf(CustomAccessibilityAction(label) { onClose(); true }) }

/** A keyboard scrolls [list]: the arrows by a few lines, Page Up and Page Down (and Space) by most of a screen, Home and End to its ends. */
@Composable
internal fun Modifier.scrollKeys(list: LazyListState): Modifier {
    val source = remember { MutableInteractionSource() }
    val scope = rememberCoroutineScope()
    val line = with(LocalDensity.current) { 64.dp.toPx() }
    return onKeyEvent { e ->
        val screen = list.layoutInfo.viewportSize.height * 0.85f
        val by = when (e.key) {
            Key.DirectionDown -> line
            Key.DirectionUp -> -line
            Key.PageDown -> screen
            Key.Spacebar -> if (e.isShiftPressed) -screen else screen
            Key.PageUp -> -screen
            Key.MoveHome, Key.MoveEnd -> 0f
            else -> return@onKeyEvent false
        }
        // At its end the arrows go on to the buttons.
        if (by > 0 && !list.canScrollForward || by < 0 && !list.canScrollBackward) return@onKeyEvent false
        if (e.type == KeyEventType.KeyDown) {
            when (e.key) {
                Key.MoveHome -> scope.launch { list.scrollToItem(0) }
                Key.MoveEnd -> scope.launch { list.scrollToItem((list.layoutInfo.totalItemsCount - 1).coerceAtLeast(0), Int.MAX_VALUE / 2) }
                else -> list.dispatchRawDelta(by)
            }
        }
        true
    }.indication(source, FocusRing).focusable(interactionSource = source)
}
