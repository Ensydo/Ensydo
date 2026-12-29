package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Search
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * What a pull opens (App.kt): the floating search, as the bar's Search opens it; null where a
 * pull opens nothing (signed out, tasks selected).
 */
val LocalPullSearch = staticCompositionLocalOf<(() -> Unit)?> { null }

/** The field below the status bar: its height, the gap over it, and how far above its place it starts (both and a status bar). */
private const val FIELD_DP = 44f
private const val GAP_DP = 8f
private const val ABOVE_DP = FIELD_DP + GAP_DP + 48f

/**
 * The hint's peek (the web's): how long after the page opened, how far of the way, and down, held
 * there and back up. (Further than the web's: held halfway it would lie under the status bar's clock.)
 */
private const val PEEK_AFTER_MS = 700L
private const val PEEK = 1f - GAP_DP / ABOVE_DP
private const val PEEK_DOWN_MS = 300
private const val PEEK_HOLD_MS = 825L
private const val PEEK_UP_MS = 375

/**
 * How far a pull has come (the web's pull-search.ts): the finger's distance at [RESIST], from a
 * drag that started at the list's top. Plain, so its arithmetic is tested without a screen.
 */
class PullTravel(private val arm: Float) {
    /** The travel now (px) */
    var travel = 0f
        private set

    /** How far down the field has come, 0 to 1 */
    val progress get() = (travel / arm).coerceIn(0f, 1f)

    /** A finger's move down past the top ([dy] > 0) or back up: what it took; true once it's armed. */
    fun pull(dy: Float): Pair<Float, Boolean> {
        if (dy < 0 && travel <= 0f) return 0f to false
        val before = travel
        travel = (travel + dy * RESIST).coerceAtLeast(0f)
        // Back up: it takes only what brought the travel back to 0, the rest scrolls the list.
        val took = if (dy < 0) (travel - before) / RESIST else dy
        return took to (travel >= arm)
    }

    fun reset() {
        travel = 0f
    }

    companion object {
        /** The web's ARM (80, so a pull isn't opened by accident: I4UGCqro), in dp of travel */
        const val ARM_DP = 80f

        /** The finger's distance counts half */
        const val RESIST = 0.5f

        /** How much of the scrim dims the page under the dropped field (the web's) */
        const val DIM = 0.14f
    }
}

/**
 * Pull down to search (iaCy6q3W, zwPKuwNj): on a phone, a page's list scrolled to its very top, a
 * downward drag pulls at half the finger's distance. The rows don't move: the page dims and a
 * search field drops in from above the top edge. Once it has come all the way down the search
 * opens at once (a tick) while the dropped field springs back up; let go earlier, it only springs
 * back. Only drags that start at the top take it: one that scrolled up to it stops there, as before.
 * A page that opens may show it for a moment ([PullHints]).
 */
// @feature:search.open-shortcut
@Composable
fun PullSearch(listState: LazyListState, ui: Chrome, content: @Composable () -> Unit) {
    val open = LocalPullSearch.current
    // A phone's (the web's): a tablet has its search in reach.
    if (open == null || LocalColumns.current.count > 1 || LocalConfiguration.current.screenWidthDp >= 600) return content()
    val opens by rememberUpdatedState(open)
    val c = LocalColors.current
    val motion = LocalMotion.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val arm = with(LocalDensity.current) { PullTravel.ARM_DP.dp.toPx() }
    val pull = remember(arm) { PullTravel(arm) }
    // What's drawn (the travel while the finger pulls, then the spring back): read in drawing only.
    val shown = remember { Animatable(0f) }
    // Whether this drag started at the top (a drag that scrolled up to it doesn't pull), as the finger came
    // down: on the page's list or on one in it (a board's column), whose scrolling only [up] sees.
    val fromTop = remember { booleanArrayOf(false) }
    // How far this drag has scrolled things back up, on balance (px).
    val up = remember { floatArrayOf(0f) }
    // What came in with the scroll now going through (px): a board's header takes some of it on the way down.
    val came = remember { floatArrayOf(0f) }
    val done = remember { booleanArrayOf(false) }
    // A finger is on the page (holding or swiping a row scrolls nothing).
    val touched = remember { booleanArrayOf(false) }
    // The hint's peek while it plays.
    val peek = remember { arrayOfNulls<Job>(1) }

    // @feature:search.pull-hint
    val hints = ui.pullHints
    // (A dialog, a sheet or a menu is a window of its own.)
    val calm by rememberUpdatedState(ui.calmForPeek && LocalWindowInfo.current.isWindowFocused)
    LaunchedEffect(hints.page, hints.left) {
        val page = hints.page ?: return@LaunchedEffect
        if (motion.reduced || !hints.due(page)) return@LaunchedEffect
        delay(PEEK_AFTER_MS)
        hints.tried()
        if (!calm || touched[0] || listState.canScrollBackward || listState.isScrollInProgress || shown.value > 0f) return@LaunchedEffect
        // (In the page's scope: counting it may restart this effect.)
        peek[0] = scope.launch {
            shown.animateTo(arm * PEEK, tween(PEEK_DOWN_MS, easing = Ease.Out))
            delay(PEEK_HOLD_MS)
            shown.animateTo(0f, tween(PEEK_UP_MS, easing = Ease.Sheet))
        }
        hints.peeks(page)
    }
    // Something opened over the page: a peek goes at once.
    LaunchedEffect(calm) {
        if (calm || peek[0]?.isActive != true) return@LaunchedEffect
        peek[0]?.cancel()
        shown.snapTo(0f)
    }

    fun springBack() {
        pull.reset()
        scope.launch { shown.animateTo(0f, motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet)) }
    }

    val connection = remember(pull) {
        object : NestedScrollConnection {
            // Back up while pulled: the travel goes first, then the list scrolls.
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                came[0] = available.y
                if (available.y >= 0f || pull.travel <= 0f) return Offset.Zero
                val (took, _) = pull.pull(available.y)
                came[0] -= took
                scope.launch { shown.snapTo(pull.travel) }
                return Offset(0f, took)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                up[0] += came[0] - available.y
                // (A pixel's rounding aside.)
                if (available.y <= 0f || !fromTop[0] || done[0] || up[0] > 1f) return Offset.Zero
                // A peek still showing: the finger takes over.
                peek[0]?.cancel()
                val (took, armed) = pull.pull(available.y)
                if (armed) {
                    done[0] = true
                    haptics.tick()
                    springBack()
                    hints.pulled()
                    opens()
                } else {
                    scope.launch { shown.snapTo(pull.travel) }
                }
                return Offset(0f, took)
            }

            // Let go: it springs back, and the fling isn't the list's.
            override suspend fun onPreFling(available: Velocity): Velocity {
                if (pull.travel <= 0f) return Velocity.Zero
                springBack()
                return available
            }
        }
    }

    val touches = Modifier.pointerInput(touched, listState) {
        awaitPointerEventScope {
            try {
                while (true) {
                    val down = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }
                    if (down && !touched[0]) {
                        fromTop[0] = !listState.canScrollBackward
                        done[0] = false
                        up[0] = 0f
                    }
                    touched[0] = down
                }
            } finally {
                touched[0] = false
            }
        }
    }
    Box(Modifier.fillMaxSize().then(touches).nestedScroll(connection)) {
        content()
        // The dim, then the field dropping in (drawn only while it's pulled).
        Box(
            Modifier
                .fillMaxSize()
                .overLayer { alpha = (shown.value / arm).coerceIn(0f, 1f) * PullTravel.DIM }
                .drawBehind { drawRect(c.sheetScrim) },
        )
        val placeholder = stringResource(R.string.search_placeholder)
        Row(
            Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(start = 12.dp, end = 12.dp, top = GAP_DP.dp)
                .fillMaxWidth()
                .height(FIELD_DP.dp)
                .graphicsLayer {
                    val p = (shown.value / arm).coerceIn(0f, 1f)
                    alpha = if (shown.value > 0f) 1f else 0f
                    // From just above the top edge (its height, its gap and the status bar) to its place.
                    translationY = -ABOVE_DP.dp.toPx() * (1f - p)
                }
                .drawShadowBehind(c, 22.dp)
                .background(c.popover, CircleShape)
                .padding(start = 12.dp)
                .testTag("pull-search")
                .clearAndSetSemantics {},
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Search, c.mutedForeground, 20.dp)
            Spacer(Modifier.width(10.dp))
            Txt(placeholder, Type.row, c.mutedForeground, maxLines = 1)
        }
    }
}
