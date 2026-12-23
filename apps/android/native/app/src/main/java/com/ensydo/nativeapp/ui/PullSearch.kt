package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.DragInteraction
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Search
import kotlinx.coroutines.launch

/**
 * What a pull opens (App.kt): the floating search, as the bar's Search opens it; null where a
 * pull opens nothing (signed out, tasks selected).
 */
val LocalPullSearch = staticCompositionLocalOf<(() -> Unit)?> { null }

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
 */
// @feature:search.open-shortcut
@Composable
fun PullSearch(listState: LazyListState, content: @Composable () -> Unit) {
    val open = LocalPullSearch.current
    // A phone's (the web's): a tablet has its search in reach.
    if (open == null || LocalConfiguration.current.screenWidthDp >= 600) return content()
    val opens by rememberUpdatedState(open)
    val c = LocalColors.current
    val motion = LocalMotion.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val arm = with(LocalDensity.current) { PullTravel.ARM_DP.dp.toPx() }
    val pull = remember(arm) { PullTravel(arm) }
    // What's drawn (the travel while the finger pulls, then the spring back): read in drawing only.
    val shown = remember { Animatable(0f) }
    // Whether this drag started at the top (a drag that scrolled up to it doesn't pull).
    val fromTop = remember { booleanArrayOf(false) }
    val done = remember { booleanArrayOf(false) }

    LaunchedEffect(listState) {
        listState.interactionSource.interactions.collect { i ->
            if (i is DragInteraction.Start) {
                fromTop[0] = !listState.canScrollBackward
                done[0] = false
            }
        }
    }

    fun springBack() {
        pull.reset()
        scope.launch { shown.animateTo(0f, motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet)) }
    }

    val connection = remember(pull) {
        object : NestedScrollConnection {
            // Back up while pulled: the travel goes first, then the list scrolls.
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y >= 0f || pull.travel <= 0f) return Offset.Zero
                val (took, _) = pull.pull(available.y)
                scope.launch { shown.snapTo(pull.travel) }
                return Offset(0f, took)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y <= 0f || !fromTop[0] || done[0]) return Offset.Zero
                val (took, armed) = pull.pull(available.y)
                if (armed) {
                    done[0] = true
                    haptics.tick()
                    springBack()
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

    Box(Modifier.fillMaxSize().nestedScroll(connection)) {
        content()
        // The dim, then the field dropping in (drawn only while it's pulled).
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = (shown.value / arm).coerceIn(0f, 1f) * PullTravel.DIM }
                .background(c.sheetScrim),
        )
        val placeholder = stringResource(R.string.search_placeholder)
        Row(
            Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(start = 12.dp, end = 12.dp, top = 8.dp)
                .fillMaxWidth()
                .height(44.dp)
                .graphicsLayer {
                    val p = (shown.value / arm).coerceIn(0f, 1f)
                    alpha = if (shown.value > 0f) 1f else 0f
                    // From just above the top edge (its height, its gap and the status bar) to its place.
                    translationY = -(size.height + 8.dp.toPx() + 48.dp.toPx()) * (1f - p)
                }
                .drawShadowBehind(c, 22.dp)
                .background(c.popover, CircleShape)
                .padding(start = 12.dp)
                .clearAndSetSemantics {}
                .testTag("pull-search"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Search, c.mutedForeground, 20.dp)
            Spacer(Modifier.width(10.dp))
            Txt(placeholder, Type.row, c.mutedForeground, maxLines = 1)
        }
    }
}
