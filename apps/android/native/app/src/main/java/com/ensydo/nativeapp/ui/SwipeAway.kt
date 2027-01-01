package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.PointerInputModifierNode
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import com.ensydo.nativeapp.ui.tokens.MotionDurations
import com.ensydo.nativeapp.ui.tokens.MotionEasings
import kotlin.math.abs
import kotlin.math.absoluteValue
import kotlin.math.max
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Which way a swiped card goes off besides sideways: up for one at the top, down at the bottom, or only sideways. */
enum class SwipeOff(val sign: Float) { Up(-1f), Down(1f), No(0f) }

/**
 * Where a card being swiped away is drawn ([swipeAway]): its offset from home, and whether it was
 * let go away (then it's on its way out of sight, and its own outro shouldn't play).
 */
@Stable
class SwipeAwayState {
    internal val x = Animatable(0f)
    internal val y = Animatable(0f)
    internal var size by mutableStateOf(IntSize.Zero)
    internal var off = SwipeOff.Up

    /** Let go far or fast enough: it flies off that way, and its dismiss has run. */
    var flung by mutableStateOf(false)
        internal set

    /** 1 at home, fading to 0 a card's width sideways (or 1.5 of its heights off). */
    val opacity: Float
        get() {
            val w = size.width.toFloat().takeIf { it > 0f } ?: return 1f
            val h = size.height.toFloat().coerceAtLeast(1f)
            return (1f - max(x.value.absoluteValue / w, max(0f, off.sign * y.value) / (h * 1.5f))).coerceIn(0f, 1f)
        }
}

@Composable
fun rememberSwipeAway(): SwipeAwayState = remember { SwipeAwayState() }

/** How far past which a let-go card goes (of its width sideways, its height off). */
internal const val FAR_X = 0.35f
internal const val FAR_Y = 0.5f

/** How fast past which a let-go card goes, in dp a millisecond (the web's 0.5 px/ms). */
internal const val FAST_DP_MS = 0.5f

/**
 * A card swiped away, as the web's (apps/web/src/lib/swipe-away.ts: the crash card, 8hkzzCvi; the
 * activity card, M83wwDip): it follows the finger on one axis, sideways or [off] (the other way it
 * only gives a little), fading as it goes. Let go far or fast enough, it flies off that way and
 * [onDismiss] runs; otherwise it goes back home. [onHold] holds the card's time while the finger
 * has it: from the touch with [holdOnTouch] (the crash card's), else once it's being swiped.
 *
 * Android's ways around it: only a finger on the card swipes it, and not from inside the system's
 * gesture insets at the screen's edges, which are the back gesture's (Ij4MOvRG); for TalkBack, the
 * part of the card it stops at takes [dismissAction].
 */
@Composable
fun Modifier.swipeAway(
    state: SwipeAwayState,
    off: SwipeOff,
    onHold: (Boolean) -> Unit,
    onDismiss: () -> Unit,
    holdOnTouch: Boolean = false,
): Modifier {
    state.off = off
    val hold by rememberUpdatedState(onHold)
    val dismiss by rememberUpdatedState(onDismiss)
    val touchHolds by rememberUpdatedState(holdOnTouch)
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val density = LocalDensity.current
    val dir = LocalLayoutDirection.current
    val gestures = WindowInsets.systemGestures
    val view = LocalView.current
    // The back gesture's strips at the screen's left and right, in the window's pixels.
    val edgeLeft by rememberUpdatedState(gestures.getLeft(density, dir).toFloat())
    val edgeRight by rememberUpdatedState(gestures.getRight(density, dir).toFloat())
    var left by remember { mutableStateOf(0f) }
    return this
        .onGloballyPositioned {
            state.size = it.size
            // (Its place without the swipe: the layer below moves it.)
            left = it.boundsInWindow().left
        }
        .graphicsLayer {
            translationX = state.x.value
            translationY = state.y.value
            alpha = state.opacity
        }
        .pointerInput(state) {
            val slop = viewConfiguration.touchSlop
            val fast = FAST_DP_MS * density.density
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                if (state.flung) return@awaitEachGesture
                // The screen's edges are the back gesture's: a touch there doesn't swipe the card.
                val atX = left + state.x.value + down.position.x
                val windowWidth = view.rootView.width.toFloat()
                if (atX < edgeLeft || (windowWidth > 0f && atX > windowWidth - edgeRight)) return@awaitEachGesture
                // From where it's drawn (it may still be going home).
                scope.launch { state.x.stop(); state.y.stop() }
                val from = Offset(state.x.value, state.y.value)
                val touchHeld = touchHolds
                if (touchHeld) hold(true)
                var held = touchHeld
                var axis: Char? = null
                var moved = Offset.Zero
                val tracker = VelocityTracker()
                var tx = from.x
                var ty = from.y
                var lastUp = down
                var cancelled = false
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    lastUp = change
                    if (!change.pressed) {
                        // (An up already consumed is a cancelled touch: back home.)
                        cancelled = change.isConsumed
                        if (axis != null) change.consume()
                        break
                    }
                    moved += change.positionChange()
                    if (axis == null) {
                        if (moved.getDistance() < slop) continue
                        axis = if (abs(moved.x) >= abs(moved.y)) 'x' else 'y'
                        if (!held) hold(true)
                        held = true
                    }
                    change.consume()
                    tracker.addPosition(change.uptimeMillis, moved)
                    val sign = state.off.sign
                    tx = if (axis == 'x') from.x + moved.x else 0f
                    val dy = from.y + moved.y
                    ty = if (axis == 'y') (if (sign * dy > 0) dy else dy / 4f) else 0f
                    val toX = tx
                    val toY = ty
                    scope.launch { state.x.snapTo(toX); state.y.snapTo(toY) }
                }
                if (lastUp.pressed) cancelled = true
                if (axis == null) {
                    if (held) hold(false)
                    return@awaitEachGesture
                }
                val v = tracker.calculateVelocity()
                val sign = state.off.sign
                val w = state.size.width.toFloat()
                val h = state.size.height.toFloat()
                val d = if (axis == 'x') tx else sign * ty
                val speed = (if (axis == 'x') v.x else sign * v.y) / 1000f
                val far = if (axis == 'x') abs(d) > w * FAR_X else d > h * FAR_Y
                val quick = if (axis == 'x') abs(speed) > fast && speed * d > 0f else speed > fast
                if (!cancelled && d != 0f && (far || quick)) {
                    state.flung = true
                    dismiss()
                    scope.fling(state, axis, if (axis == 'x') tx else ty, speed, motion.reduced)
                } else {
                    hold(false)
                    scope.launch { state.x.animateTo(0f, motion.tween(MotionDurations.move, easing = MotionEasings.easeOut)) }
                    scope.launch { state.y.animateTo(0f, motion.tween(MotionDurations.move, easing = MotionEasings.easeOut)) }
                }
            }
        }
}

/**
 * What a swipe does, among TalkBack's actions under [label]: for a node it stops at (one that's
 * clicked, or with its words merged), as it offers no others' actions.
 */
fun Modifier.dismissAction(label: String, onDismiss: () -> Unit): Modifier = semantics {
    customActions = listOf(
        CustomAccessibilityAction(label) {
            onDismiss()
            true
        },
    )
}

/**
 * Tells [onTap] of a finger that comes down anywhere outside this node's [bounds] (in the window),
 * and leaves the touch to what's below. Not a mouse's click.
 */
internal fun Modifier.touchOutside(bounds: () -> Rect, onTap: () -> Unit): Modifier = this then TouchOutside(bounds, onTap)

private data class TouchOutside(val bounds: () -> Rect, val onTap: () -> Unit) : ModifierNodeElement<TouchOutsideNode>() {
    override fun create() = TouchOutsideNode(bounds, onTap)
    override fun update(node: TouchOutsideNode) {
        node.bounds = bounds
        node.onTap = onTap
    }
}

private class TouchOutsideNode(var bounds: () -> Rect, var onTap: () -> Unit) : Modifier.Node(), PointerInputModifierNode {
    override fun onPointerEvent(pointerEvent: PointerEvent, pass: PointerEventPass, bounds: IntSize) {
        if (pass != PointerEventPass.Initial || pointerEvent.type != PointerEventType.Press) return
        val down = pointerEvent.changes.firstOrNull { it.changedToDownIgnoreConsumed() } ?: return
        if (down.type == PointerType.Mouse) return
        if (!this.bounds().contains(requireLayoutCoordinates().localToWindow(down.position))) onTap()
    }

    override fun onCancelPointerInput() = Unit

    /** What's under it gets the touch as well. */
    override fun sharePointerInputWithSiblings() = true
}

/** On from where it was let go, out of sight that way, at about the speed it went. */
private fun CoroutineScope.fling(state: SwipeAwayState, axis: Char, at: Float, speed: Float, reduced: Boolean) {
    val w = state.size.width.toFloat()
    val h = state.size.height.toFloat()
    val a = if (axis == 'x') state.x else state.y
    val to = if (axis == 'x') (if (at < 0f) -w else w) * 1.2f else state.off.sign * h * 2f
    val ms = if (reduced) 0 else ((abs(to - at) / max(abs(speed), 1f)).toInt()).coerceIn(MotionDurations.popOut, MotionDurations.move)
    launch {
        a.snapTo(at)
        a.animateTo(to, tween(ms, easing = LinearEasing))
    }
}
