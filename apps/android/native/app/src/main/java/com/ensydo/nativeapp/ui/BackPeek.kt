package com.ensydo.nativeapp.ui

import android.os.SystemClock
import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.round

/** How small a layer gets under the finger, as Android's own back previews (and the web app's peek). */
internal const val PEEK_SCALE = 0.9f

/** Material's curve from the gesture's progress to the preview's: most of it early, so it answers at once. */
private val BackCurve = CubicBezierEasing(0.1f, 0.1f, 0f, 1f)

/**
 * A layer's predictive back: while the finger is on the back gesture the layer shrinks to 90 % and
 * moves away from the edge swiped ([peekBack]); let go, it closes from there ([PeekBack]'s
 * `onBack`), taken back, it returns. With [DevSwitches.PredictiveBack] off or reduced motion it only closes.
 * With a [style] being tried ([BackStyle]) it's drawn as that says, whether the switch is on or not.
 */
@Stable
class BackPeek internal constructor(private val scope: CoroutineScope, private val poses: (BackStyle, Float, Float) -> BackPose) {
    /** 0 at rest, 1 at the gesture's end. */
    var value by mutableFloatStateOf(0f)
        private set

    /** The style being tried; null: the preview as it is. Read as it's drawn. */
    internal var style by mutableStateOf<BackStyle?>(null)

    /** Where a gesture that caught the layer on its way back began. */
    private var base = 0f

    /** Away from the edge swiped: 1 to the right, -1 to the left, 0 for a back without an edge. */
    private var side = 0f
    private var job: Job? = null
    private var speed = GestureSpeed()

    internal val shift: Float get() = side * value
    internal val way: Float get() = side

    internal fun follow(e: BackEventCompat) {
        if (gone > 0f) return // It's leaving already.
        // Caught on its way back: it goes on from there, on its side.
        if (job?.isActive == true && style != null) base = value
        job?.cancel()
        val s = style
        if (base == 0f) {
            side = if (s?.rightward == true) 1f else when (e.swipeEdge) {
                BackEventCompat.EDGE_LEFT -> 1f
                BackEventCompat.EDGE_RIGHT -> -1f
                // (Without an edge a style that goes sideways still has to go somewhere.)
                else -> if (s != null) 1f else 0f
            }
        }
        val v = s?.held(e.progress) ?: peekProgress(e)
        value = base + (1f - base) * v
        if (s != null) speed.add(SystemClock.uptimeMillis(), base + (1f - base) * s.finger(e.progress))
        if (value > 0f) out = true
    }

    /** Back to rest from where it's drawn: the gesture was taken back, or the layer closes and its own motion takes over. */
    fun settle(ms: Int = EnsydoTokens.duration.move) {
        if (gone > 0f) return
        job?.cancel()
        base = 0f
        if (value == 0f) {
            out = false
            return
        }
        job = scope.launch {
            if (style?.slides == true) {
                val back = Momentum(value, 0f, speed.at(SystemClock.uptimeMillis()), ms.toFloat())
                animate(0f, 1f, animationSpec = Motion().tween(back.ms, easing = LinearEasing)) { t, _ -> value = back.at(t) }
            } else if (style?.shifts == true) {
                animate(value, 0f, animationSpec = Motion().tween((BackShift.MS * value).toInt(), easing = LinearEasing)) { v, _ -> value = v }
            } else {
                animate(value, 0f, animationSpec = Motion().tween(ms, easing = Ease.Out)) { v, _ -> value = v }
            }
            out = false
        }
    }

    /** The page below shows: from the gesture's first move until the page is back at rest. */
    var out by mutableStateOf(false)
        private set

    /** How far a page let go has left (0 to 1): it fades and moves on the way it was going. */
    var gone by mutableFloatStateOf(0f)
        private set

    /** The most of a page sliding off that's still seen ([SlideOut.fading]). */
    internal var fading by mutableFloatStateOf(1f)
        private set

    /** The page leaves from where it's drawn, then [done]. A second back meanwhile is for the page below: both go at once ([done] twice). */
    fun leave(ms: Int, done: () -> Unit) {
        val leaving = job?.isActive == true && gone > 0f
        job?.cancel()
        if (leaving) done()
        style?.takeIf { it.rightward && gone == 0f }?.let { return slideOut(it, done) }
        if (value == 0f || gone > 0f) return done()
        job = scope.launch {
            animate(0f, 1f, animationSpec = Motion().tween(rest(ms), easing = Ease.Out)) { v, _ -> gone = v }
            done()
        }
    }

    /** [leave] in [BackSlide]: on at the finger's speed, or all of the way for the Back button. In [BackShift] what's left of its motion plays. */
    private fun slideOut(s: BackStyle, done: () -> Unit) {
        val rest = if (s.shifts) null else SlideOut(s, value, speed.at(SystemClock.uptimeMillis()))
        val fresh = !out
        side = 1f
        out = true
        // It's leaving from here on, for a second back or a gesture before the first frame.
        gone = Float.MIN_VALUE
        job = scope.launch {
            // The page below is made in the first frame: it moves from the next, so what that took isn't skipped.
            if (fresh) repeat(2) { withFrameNanos {} }
            if (rest == null) {
                animate(value, 1f, animationSpec = Motion().tween((BackShift.MS * (1f - value)).toInt(), easing = LinearEasing)) { v, _ -> value = v }
            } else if (rest.ms > 0) {
                animate(0f, rest.ms.toFloat(), animationSpec = Motion().tween(rest.ms, easing = LinearEasing)) { t, _ ->
                    value = rest.v(t)
                    gone = rest.gone(t).coerceAtLeast(Float.MIN_VALUE)
                    fading = rest.fading(t)
                }
            }
            done()
        }
    }

    /** What's left of [ms] from where the finger let go, by how far a style still has to go: one that's gone at its maximum has nothing more to play there. */
    private fun rest(ms: Int): Int {
        val from = poseAt(0f) ?: return ms
        val end = poseAt(1f) ?: return ms
        if (from.away()) return 0
        val left = maxOf(abs(end.x - from.x), abs(end.y - from.y), abs(end.alpha - from.alpha)).coerceAtMost(1f)
        return (ms * (0.3f + 0.7f * left)).toInt()
    }

    private fun poseAt(gone: Float): BackPose? = style?.let { poses(it, value, gone) }

    /** Still there after it left (what it asked for wasn't done): it comes back. */
    internal fun comeBack() {
        if (gone == 0f) return
        job?.cancel()
        val far = gone
        val faded = fading
        job = scope.launch {
            animate(1f, 0f, animationSpec = Motion().tween(EnsydoTokens.duration.move, easing = Ease.Out)) { left, _ ->
                gone = far * left
                fading = lerpF(1f, faded, left)
            }
            settle()
        }
    }

    /** At rest at once: the layer is gone. */
    fun reset() {
        job?.cancel()
        value = 0f
        base = 0f
        gone = 0f
        fading = 1f
        speed = GestureSpeed()
        veiled = false
        out = false
    }

    /** The layer as its style has it now. */
    internal val pose: BackPose get() = poseAt(gone)?.let { if (fading < it.alpha) it.copy(alpha = fading) else it } ?: BackPose.Rest

    /** The curve of a layer's own closing: one the finger has begun to close goes on at once, not from a standstill. */
    internal val closing: Easing get() = if (value > 0f) Ease.Out else Ease.In

    /** What the gesture leaves of the veil under the layer; 1 once that goes its own way ([takeVeil]). */
    internal val veil: Float get() = style?.takeUnless { veiled }?.let { BackLayers.veil(it, value, gone) } ?: 1f
    private var veiled by mutableStateOf(false)

    /** The veil as it's drawn, for a closing that takes it on from here. */
    internal fun takeVeil(): Float = veil.also { veiled = true }
}

/** [style]: the one being tried for this layer; [poses]: how it has the layer, a page's ([BackPages.top]) or one over the page. */
@Composable
internal fun rememberBackPeek(style: BackStyle? = null, poses: (BackStyle, Float, Float) -> BackPose = BackLayers::riding): BackPeek {
    val scope = rememberCoroutineScope()
    return remember { BackPeek(scope, poses).also { it.style = style } }.also { p -> SideEffect { p.style = style } }
}

/** Back closes a layer ([onBack]), which follows the finger until then. */
@Composable
fun PeekBack(peek: BackPeek, enabled: Boolean = true, onBack: () -> Unit) =
    FollowBack(enabled, { peek.follow(it) }, { peek.settle() }, follows = devOn(DevSwitches.PredictiveBack) || peek.style != null, onBack)

/**
 * The back gesture for what draws it itself: [follow] at each step, then [cancel] or [onBack]. Unless it
 * [follows] ([DevSwitches.PredictiveBack], off until the owner picks) or with reduced motion nothing does.
 */
@Composable
fun FollowBack(enabled: Boolean, follow: (BackEventCompat) -> Unit, cancel: () -> Unit, follows: Boolean = devOn(DevSwitches.PredictiveBack), onBack: () -> Unit) {
    val moves by rememberUpdatedState(follows && !LocalMotion.current.reduced)
    PredictiveBackHandler(enabled) { events ->
        try {
            events.collect { if (moves) follow(it) }
        } catch (e: CancellationException) {
            cancel()
            throw e
        }
        onBack()
    }
}

/** The gesture's progress as a preview shows it (most of it early). */
internal fun peekProgress(e: BackEventCompat): Float = BackCurve.transform(e.progress.coerceIn(0f, 1f))

/**
 * A page under the back gesture: it shrinks as a layer does, with a card's corners and its own
 * background over the page below, and let go it fades out on its way.
 */
@Composable
fun Modifier.peekPage(peek: BackPeek): Modifier {
    val c = LocalColors.current
    if (peek.style != null) return posed(c.background, { peek.out }, { peek.way }) { peek.pose }
    return peekBack(peek)
        .graphicsLayer {
            val v = peek.value
            if (v > 0f) {
                translationX = peek.way * peek.gone * 96.dp.toPx()
                alpha = 1f - peek.gone
                clip = true
                shape = RoundedCornerShape(EnsydoTokens.radius.card * v)
            }
        }
        .drawBehind { if (peek.value > 0f) drawRect(c.background) }
}

/** A page as a style has it, while the gesture is [on]: its own [fill] behind it, moved [way] (1 or -1) by its pose. */
internal fun Modifier.posed(fill: Color, on: () -> Boolean, way: () -> Float, pose: () -> BackPose?) = graphicsLayer {
    // (A layer of its own, where the page rests: a see-through one cuts off what's drawn beyond it, [edgeOn].)
    alpha = (if (on()) pose() else null)?.alpha?.coerceIn(0f, 1f) ?: 1f
}.graphicsLayer {
    val p = (if (on()) pose() else null) ?: return@graphicsLayer
    val x = way() * (p.x * size.width + p.shift.toPx())
    // (On whole pixels: between two, what's under a header's ground shows through at the page's edge.)
    translationX = if (p.scale == 1f) round(x) else x
    scaleX = p.scale
    scaleY = p.scale
    if (p.round > 0f) {
        clip = true
        shape = RoundedCornerShape(EnsydoTokens.radius.card * p.round)
    }
}.drawBehind { if (on()) drawRect(fill) }

/** Draws a layer as [peek] has it, shrinking around [origin] (read as it's drawn). [fades] false: its alpha is drawn further in ([BackPeek.pose]), where nothing is cut off. */
internal fun Modifier.peekBack(peek: BackPeek, fades: Boolean = true, origin: () -> TransformOrigin = { TransformOrigin.Center }) = graphicsLayer {
    val v = peek.value
    if (peek.style != null) {
        if (v == 0f) return@graphicsLayer
        val p = peek.pose
        translationX = peek.way * p.x * size.width
        translationY = p.y * size.height
        scaleX = p.scale
        scaleY = p.scale
        transformOrigin = origin()
        if (fades) alpha = p.alpha.coerceIn(0f, 1f)
        return@graphicsLayer
    }
    if (v > 0f) {
        val s = lerpF(1f, PEEK_SCALE, v)
        scaleX = s
        scaleY = s
        transformOrigin = origin()
        // Material's: a 20th of the width, less the 8 dp it keeps from the screen's side.
        translationX = peek.shift * (size.width / 20f - 8.dp.toPx()).coerceAtLeast(0f)
    }
}
