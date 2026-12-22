package com.ensydo.nativeapp.ui

import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animate
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** How small a layer gets under the finger, as Android's own back previews (and the web app's peek). */
internal const val PEEK_SCALE = 0.9f

/** Material's curve from the gesture's progress to the preview's: most of it early, so it answers at once. */
private val BackCurve = CubicBezierEasing(0.1f, 0.1f, 0f, 1f)

/**
 * A layer's predictive back: while the finger is on the back gesture the layer shrinks to 90 % and
 * moves away from the edge swiped ([peekBack]); let go, it closes from there ([PeekBack]'s
 * `onBack`), taken back, it returns. With [DevSwitches.PredictiveBack] off or reduced motion it only closes.
 */
@Stable
class BackPeek(private val scope: CoroutineScope) {
    /** 0 at rest, 1 at the gesture's end. */
    var value by mutableFloatStateOf(0f)
        private set

    /** Away from the edge swiped: 1 to the right, -1 to the left, 0 for a back without an edge. */
    private var side = 0f
    private var job: Job? = null

    internal val shift: Float get() = side * value
    internal val way: Float get() = side

    internal fun follow(e: BackEventCompat) {
        if (gone > 0f) return // It's leaving already.
        job?.cancel()
        side = when (e.swipeEdge) {
            BackEventCompat.EDGE_LEFT -> 1f
            BackEventCompat.EDGE_RIGHT -> -1f
            else -> 0f
        }
        value = peekProgress(e)
        if (value > 0f) out = true
    }

    /** Back to rest from where it's drawn: the gesture was taken back, or the layer closes and its own motion takes over. */
    fun settle(ms: Int = EnsydoTokens.duration.move) {
        if (gone > 0f) return
        job?.cancel()
        if (value == 0f) {
            out = false
            return
        }
        job = scope.launch {
            animate(value, 0f, animationSpec = Motion().tween(ms, easing = Ease.Out)) { v, _ -> value = v }
            out = false
        }
    }

    /** The page below shows: from the gesture's first move until the page is back at rest. */
    var out by mutableStateOf(false)
        private set

    /** How far a page let go has left (0 to 1): it fades and moves on the way it was going. */
    var gone by mutableFloatStateOf(0f)
        private set

    /** The page leaves from where it's drawn, then [done]. A second back meanwhile is for the page below: both go at once ([done] twice). */
    fun leave(ms: Int, done: () -> Unit) {
        val leaving = job?.isActive == true && gone > 0f
        job?.cancel()
        if (leaving) done()
        if (value == 0f || gone > 0f) return done()
        job = scope.launch {
            animate(0f, 1f, animationSpec = Motion().tween(ms, easing = Ease.Out)) { v, _ -> gone = v }
            done()
        }
    }

    /** At rest at once: the layer is gone. */
    fun reset() {
        job?.cancel()
        value = 0f
        out = false
    }
}

@Composable
fun rememberBackPeek(): BackPeek {
    val scope = rememberCoroutineScope()
    return remember { BackPeek(scope) }
}

/** Back closes a layer ([onBack]), which follows the finger until then. */
@Composable
fun PeekBack(peek: BackPeek, enabled: Boolean = true, onBack: () -> Unit) =
    FollowBack(enabled, { peek.follow(it) }, { peek.settle() }, onBack)

/**
 * The back gesture for what draws it itself: [follow] at each step, then [cancel] or [onBack]. Without
 * [DevSwitches.PredictiveBack] (off until the owner picks) or with reduced motion nothing follows.
 */
@Composable
fun FollowBack(enabled: Boolean, follow: (BackEventCompat) -> Unit, cancel: () -> Unit, onBack: () -> Unit) {
    val follows = devOn(DevSwitches.PredictiveBack) && !LocalMotion.current.reduced
    PredictiveBackHandler(enabled) { events ->
        try {
            events.collect { if (follows) follow(it) }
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

/** Draws a layer as [peek] has it, shrinking around [origin] (read as it's drawn). */
fun Modifier.peekBack(peek: BackPeek, origin: () -> TransformOrigin = { TransformOrigin.Center }) = graphicsLayer {
    val v = peek.value
    if (v > 0f) {
        val s = lerpF(1f, PEEK_SCALE, v)
        scaleX = s
        scaleY = s
        transformOrigin = origin()
        // Material's: a 20th of the width, less the 8 dp it keeps from the screen's side.
        translationX = peek.shift * (size.width / 20f - 8.dp.toPx()).coerceAtLeast(0f)
    }
}
