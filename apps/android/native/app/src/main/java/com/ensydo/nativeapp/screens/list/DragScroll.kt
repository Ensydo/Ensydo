package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.board.bottomRoom
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.StuckHead
import kotlin.math.abs

/**
 * Near the top or the bottom, a page ([listState]) scrolls under the row dragged on it, faster the
 * closer the [finger] (its y in the root; null: nothing is dragged on the page) is to what floats
 * there: the header, [top] px below the page's own top [listTop], and the bottom bar. Not before the
 * finger has moved: held still, the row is only selected. Frames are asked for only while the finger is
 * there and the page can still go that way; [scrolled] after each that moved the page.
 */
// @feature:tasks.drag-reorder
@Composable
internal fun DragScroll(listState: LazyListState, top: Int, listTop: () -> Float, finger: () -> Float?, scrolled: () -> Unit, stuck: StuckHead? = null) {
    val density = LocalDensity.current
    val drop by rememberUpdatedState(LocalListDrop.current)
    val room = with(density) { bottomRoom().toPx() }
    val edges = with(density) { DragEdges(DRAG_EDGE.toPx(), BOTTOM_EDGE.toPx()) }
    val fingerNow by rememberUpdatedState(finger)
    val listTopNow by rememberUpdatedState(listTop)
    val scrolledNow by rememberUpdatedState(scrolled)
    // Moved up or down since it came onto the page.
    var moved by remember { mutableStateOf(false) }
    val slop = with(density) { MOVED.toPx() }
    LaunchedEffect(slop) {
        var start: Float? = null
        snapshotFlow { fingerNow() }.collect { y ->
            if (y == null) moved = false
            val from = start
            start = if (y == null) null else from ?: y
            if (y != null && from != null && abs(y - from) > slop) moved = true
        }
    }
    fun speed(): Float {
        val y = fingerNow()?.takeIf { moved } ?: return 0f
        val from = listTopNow()
        val height = listState.layoutInfo.viewportSize.height
        // The bar's top, where there is one: the page runs on under it.
        val bar = drop?.barTop?.let { it - from } ?: (height - room)
        return edges.speed(y - from, (top + (stuck?.cover ?: 0)).toFloat(), bar.coerceAtMost(height.toFloat()))
    }
    // Only where the page can still go that way: at its end no frames are asked for.
    fun going(s: Float) = (s < 0f && listState.canScrollBackward) || (s > 0f && listState.canScrollForward)
    val atEdge by remember(edges, top, room, stuck) { derivedStateOf { going(speed()) } }
    LaunchedEffect(atEdge) {
        if (!atEdge) return@LaunchedEffect
        val most = with(density) { DRAG_SPEED.toPx() }
        while (true) {
            withFrameNanos {}
            val s = speed()
            if (!going(s)) break
            val by = s * most
            if (listState.scrollBy(by) != 0f) scrolledNow()
        }
    }
}

/** How far from the header and from the bottom bar a dragged row starts to scroll the page, px. */
internal data class DragEdges(val top: Float, val bottom: Float) {
    /** The scroll for a finger at [y] on a page clear from [from] to [to]: 0 in the middle, up to -1 (up) or 1 (down) at what floats there. */
    fun speed(y: Float, from: Float, to: Float): Float {
        // In a low window (a phone on its side) they shrink, so the page stands still in its middle third.
        val most = ((to - from) / 3f).coerceAtLeast(1f)
        val top = top.coerceAtMost(most)
        val bottom = bottom.coerceAtMost(most)
        return when {
            y < from + top -> -((from + top - y) / top).coerceAtMost(1f)
            y > to - bottom -> ((y - (to - bottom)) / bottom).coerceAtMost(1f)
            else -> 0f
        }
    }
}

private val DRAG_EDGE = 72.dp

/** Above the bar: Quick edit's pill (12 + 56 dp) stands there and stops the scroll, so it starts above that. */
private val BOTTOM_EDGE = 108.dp

/** How far the finger goes until the held row is dragged (Swipe.kt's slop). */
private val MOVED = 10.dp

/** The fastest scroll per frame. */
private val DRAG_SPEED = 16.dp
