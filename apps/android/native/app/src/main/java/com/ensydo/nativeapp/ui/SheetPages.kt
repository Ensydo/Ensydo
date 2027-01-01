package com.ensydo.nativeapp.ui

import android.os.SystemClock
import androidx.activity.BackEventCompat
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** How far a back gesture held at its end pulls the page aside: it peeks at the one under it, letting go finishes it. */
private const val PEEK = 0.4f

/** Whether the page around is still one of its sheet's: false while it slides off, on the way back. */
internal val LocalPageStays = staticCompositionLocalOf { { true } }

/** Whether the page around is the one its sheet shows: false under another one, where a back gesture lets it be seen, and sliding off. */
internal val LocalPageShown = staticCompositionLocalOf { { true } }

/**
 * A sheet's pages, one at a time: [stack] is where it is, the sheet's first page to the one shown.
 * A deeper page slides in over the one it came from, which moves a quarter aside; back ([onBack]:
 * take the last one off the stack) slides it out again, and the back gesture pulls it along. The
 * sheet's height goes with it, in the same time. On the first page back is the sheet's own. A page
 * under another one keeps its scroll and its fields. Reduced motion: the pages change at once.
 * The sign-in's whole pages move by it too ([full], SignInPages).
 */
@Composable
fun <P : Enum<P>> SheetPages(
    stack: List<P>,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    /** What the pages lie on. */
    fill: Color = LocalColors.current.popover,
    /** Each page is as tall as there is room (the whole screen), not as its content. */
    full: Boolean = false,
    /** Back does nothing just now (the page waits for an answer, or has to be finished). */
    held: Boolean = false,
    page: @Composable ColumnScope.(P) -> Unit,
) {
    val motion = LocalMotion.current
    val at = remember { SeekableTransitionState(stack) }
    val kept = rememberSaveableStateHolder()
    val scope = rememberCoroutineScope()
    val now by rememberUpdatedState(stack)
    val back by rememberUpdatedState(onBack)
    val rides = LocalSheetRides.current
    // How a page goes back (a style being tried, ui/BackStyle.kt), and which way: 1 to the right, -1 to the left after a swipe from that edge.
    val style by rememberUpdatedState(LocalDev.current.backSheetPages())
    var way by remember { mutableIntStateOf(1) }
    // The two pages of one that slides ([BackSlide]).
    val slid = remember { SlidPages() }
    // The way back after a gesture that was let go of again.
    val settling = remember { arrayOfNulls<Job>(1) }
    // The stack the last back went from: a second one before it's drawn anew goes no further.
    val done = remember { arrayOfNulls<Any>(1) }

    // A page that's gone starts anew the next time.
    fun forget(from: List<P>, to: List<P>) = from.indices.filter { to.getOrNull(it) != from[it] }.forEach { kept.removeState(key(from.take(it + 1))) }

    LaunchedEffect(stack) {
        settling[0]?.cancel()
        val from = at.currentState
        // (Another one while a page slides off: that one is gone.)
        if (slid.leaving) {
            forget(from, at.targetState)
            slid.finish(at)
        }
        val top = at.currentState
        val slides = style?.takeIf { it.slides && !motion.reduced && stack.size < top.size && top.take(stack.size) == stack }
        if (slides != null) {
            slid.leave(at, top, stack, slides, SystemClock.uptimeMillis())
        } else {
            slid.rest(null)
            if (motion.reduced) at.snapTo(stack) else at.animateTo(stack, tween(EnsydoTokens.duration.open, easing = Ease.Sheet))
        }
        way = 1
        forget(from, stack)
        if (slides != null) slid.done(top)
    }
    BackHandler(enabled = held) {}
    PredictiveBackHandler(enabled = stack.size > 1 && !held) { progress ->
        val top = now
        val under = top.dropLast(1)
        settling[0]?.cancel()
        if (slid.leaving) slid.finish(at)
        val tried = style
        val slides = tried?.slides == true
        // Caught on its way back it goes on from there.
        val base = if (tried != null && at.targetState == under && at.currentState == top) { if (slides) slid.v else at.fraction } else 0f
        try {
            var pulled = false
            progress.collect {
                if (motion.reduced || now != top) return@collect
                // Still sliding in: it's there from here on, for the gesture to pull.
                if (!pulled && at.currentState != top) {
                    at.snapTo(top)
                    // (The one before it has to go first, or it comes back the way it was leaving: aside and faded.)
                    if (slides) withFrameNanos {}
                    if (now != top) return@collect
                }
                if (!pulled && slides && base == 0f) slid.rest(top)
                if (!pulled && tried != null && base == 0f) way = if (it.swipeEdge == BackEventCompat.EDGE_RIGHT) -1 else 1
                pulled = true
                if (tried != null && slides) {
                    slid.pull(base + (1f - base) * tried.held(it.progress), base + (1f - base) * tried.finger(it.progress), SystemClock.uptimeMillis())
                    at.seekTo(slid.v, under)
                    return@collect
                }
                val pull = if (tried != null) base + (1f - base) * tried.held(it.progress) * tried.far else it.progress * PEEK
                at.seekTo(pull.coerceAtMost(1f), under)
            }
            // Another back may have come first (the arrow, in the same frame).
            if (now == top && done[0] !== top) {
                done[0] = top
                back()
                // Refused (a tap just before it made the page wait, not drawn yet): the next one counts again.
                scope.launch {
                    repeat(2) { withFrameNanos {} }
                    if (now == top && done[0] === top) done[0] = null
                }
            }
        } catch (e: CancellationException) {
            settling[0] = scope.launch {
                if (now == top && at.targetState == under) {
                    if (slides) slid.takenBack(at, under, SystemClock.uptimeMillis())
                    else animate(at.fraction, 0f, animationSpec = tween(EnsydoTokens.duration.fade, easing = Ease.Out)) { v, _ ->
                        launch { at.seekTo(v, under) }
                    }
                    at.snapTo(top)
                    way = 1
                    if (slides) slid.done(top)
                }
            }
            throw e
        }
    }
    rememberTransition(at, label = "sheet-pages").AnimatedContent(
        modifier = if (full) modifier.fillMaxSize() else modifier.fillMaxWidth(),
        contentKey = { key(it) },
        transitionSpec = {
            // Linear here: the curve is the seek's own, so a gesture and its end run on one line.
            val ms = EnsydoTokens.duration.open
            val moves = if (targetState.size >= initialState.size) {
                slideInHorizontally(tween(ms, easing = LinearEasing)) { it } togetherWith
                    slideOutHorizontally(tween(ms, easing = LinearEasing)) { -it / 4 } + fadeOut(tween(ms, easing = LinearEasing))
            } else if (slid.top == initialState) {
                // [slidden] moves them; the page on top stays until it's gone.
                EnterTransition.None togetherWith ExitTransition.KeepUntilTransitionsFinished
            } else if (style?.pick == "B") {
                fadeIn(tween(ms, easing = LinearEasing)) togetherWith fadeOut(tween(ms, easing = LinearEasing))
            } else if (style?.pick == "C") {
                scaleIn(tween(ms, easing = LinearEasing), 1.08f) + fadeIn(tween(ms, easing = LinearEasing)) togetherWith
                    scaleOut(tween(ms, easing = LinearEasing), 0.85f) + fadeOut(tween(ms, easing = LinearEasing))
            } else if (way < 0) {
                slideInHorizontally(tween(ms, easing = LinearEasing)) { it / 4 } + fadeIn(tween(ms, easing = LinearEasing)) togetherWith
                    slideOutHorizontally(tween(ms, easing = LinearEasing)) { -it }
            } else {
                slideInHorizontally(tween(ms, easing = LinearEasing)) { -it / 4 } + fadeIn(tween(ms, easing = LinearEasing)) togetherWith
                    slideOutHorizontally(tween(ms, easing = LinearEasing)) { it }
            }
            moves.targetContentZIndex = targetState.size.toFloat()
            // (Sliding, the taller one shows only as far as the sheet is by then.)
            val slides = slid.top == initialState && targetState.size < initialState.size
            // While the sheet itself still rides up, the height changes at once and the ride takes it there
            // (M3's sheet starts its ride anew with each new height, so it would wait for the last one).
            val sized: FiniteAnimationSpec<IntSize> = if (rides()) snap() else tween(ms, easing = LinearEasing)
            moves using SizeTransform(clip = slides) { _, _ -> sized }
        },
    ) { s ->
        kept.SaveableStateProvider(key(s)) {
            Column((if (full) Modifier.fillMaxSize() else Modifier.fillMaxWidth()).then(style?.takeIf { it.slides }?.let { Modifier.slidden(slid, s, it, fill) } ?: Modifier.background(fill))) {
                val stays = remember(s) { { now.size >= s.size && now.take(s.size) == s } }
                val shown = remember(s) { { now == s } }
                CompositionLocalProvider(LocalPageStays provides stays, LocalPageShown provides shown) { page(s.last()) }
            }
        }
    }
}

private fun key(stack: List<Enum<*>>) = stack.joinToString("/") { it.name }
