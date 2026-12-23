package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged

/**
 * A card's rows whose edges scroll it while a sliding finger rests there ([PickRegistry.finger]):
 * the web's `edge` (mobile-nav/menu.svelte.ts). The row that comes under the finger is lit. Goes
 * around the scroller, before its `verticalScroll`, or on the lazy column. (TalkBack scrolls the rows by itself.)
 */
// @feature:views.phone-bar-edge-scroll
@Composable
internal fun Modifier.edgeScroll(picks: PickRegistry, scroll: ScrollableState): Modifier {
    val density = LocalDensity.current
    var box by remember { mutableStateOf(Rect.Zero) }
    LaunchedEffect(picks, scroll, density) {
        snapshotFlow { picks.finger?.let { edgeWay(it.y, box, picks.guard, density) } ?: 0 }
            .distinctUntilChanged()
            .collectLatest { way ->
                if (way == 0) return@collectLatest
                var last = withFrameNanos { it }
                do {
                    val now = withFrameNanos { it }
                    // By time, so it's as fast at 120 frames a second as at 60.
                    val step = way * EDGE_SPEED * density.density * ((now - last) / 1e9f).coerceAtMost(0.1f)
                    last = now
                    val moved = scroll.dispatchRawDelta(step)
                    picks.relight()
                } while (step == 0f || moved != 0f)
                // The last step's rows are placed a frame later.
                withFrameNanos { }
                picks.relight()
            }
    }
    return onGloballyPositioned { box = it.boundsInRoot() }
}

/** Which way a finger at [y] scrolls the rows in [box]: up (-1) at its top edge, down (1) at its bottom's, or the bar's ([guard]) where that covers it. */
internal fun edgeWay(y: Float, box: Rect, guard: Rect, density: Density): Int = with(density) {
    val bottom = if (guard.isEmpty) box.bottom else minOf(box.bottom, guard.top)
    when {
        box.isEmpty -> 0
        y < box.top + 28.dp.toPx() && y > box.top - 60.dp.toPx() -> -1
        y > bottom - 28.dp.toPx() && y < bottom + 6.dp.toPx() -> 1
        else -> 0
    }
}

/** dp a second (the web's 6 px a frame). */
private const val EDGE_SPEED = 360f
