package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import kotlin.math.max

/**
 * How the app's window is shared out (A8eExgIn): one column on a phone, the list with the open task beside
 * it from [TWO] wide. It goes by the window, not the device: an app in split screen has its part of it.
 */
@Immutable
data class Columns(
    val count: Int,
    /** The list's column: all of the window while no task is open. */
    val list: Dp,
    /** The open task's column; 0: none is open beside the list. */
    val task: Dp,
) {
    /** What the list keeps free on each side so its rows stay readable, and its header so its title and buttons stand over them. */
    val side: Dp get() = if (count == 1) 0.dp else ((list - READABLE) / 2).coerceAtLeast(0.dp)
    val headSide: Dp get() = if (count == 1) 0.dp else ((list - READABLE_HEAD) / 2).coerceAtLeast(0.dp)
}

private val TWO = 600.dp

/** A window lower than this (a phone on its side) stays one column, however wide. */
private val LOW = 480.dp

private val READABLE = 660.dp
private val READABLE_HEAD = 676.dp

/** The bar's pill is no wider than this, in the middle of the list's column. */
internal val PILL_MAX = 400.dp

/** The open task's island: from its column's sides, and from below. */
internal val PANEL_START = 10.dp
internal val PANEL_TOP = 10.dp
internal val PANEL_END = 12.dp
internal val PANEL_BOTTOM = 12.dp
internal val PANEL_RADIUS = 24.dp

/** Its × in the corner, and how far it comes in from the side as it opens. */
internal val PANEL_CLOSE = 44.dp
internal val PANEL_CLOSE_EDGE = 6.dp
internal val PANEL_SLIDE = 28.dp
internal const val PANEL_MS = 220

/** How a window [width] by [height] is shared out. With larger text the second column comes later: it needs the room itself. */
fun columnsOf(width: Dp, height: Dp, fontScale: Float, taskOpen: Boolean): Columns {
    val count = if (height < LOW || width / max(1f, fontScale) < TWO) 1 else 2
    val list = if (count == 1 || !taskOpen) width else (width * 0.47f).coerceIn(300.dp, 480.dp)
    return Columns(count, list, width - list)
}

/** The list's column as its pages see it. */
internal val LocalColumns = compositionLocalOf { Columns(1, 0.dp, 0.dp) }

/** How far a page's content, and its header's, stands in from its column's sides. */
@Immutable
internal data class PageSides(val list: Dp = 0.dp, val head: Dp = 0.dp)

internal val LocalPageSides = compositionLocalOf { PageSides() }

/** What's in the list's column, at the window's start. */
@Composable
internal fun ListColumn(columns: Columns, content: @Composable BoxScope.() -> Unit) = Box(Modifier.width(columns.list).fillMaxHeight(), Alignment.TopStart, content = content)

/** The pill's sides in a column [width] wide, at least [edge]. */
internal fun pillEdge(width: Dp, edge: Dp, columns: Int): Dp = if (columns == 1) edge else ((width - min(PILL_MAX, width)) / 2).coerceAtLeast(edge)

/** What lies over a page's rows, in line with them. */
@Composable
internal fun BoxScope.OverRows(side: Dp, content: @Composable BoxScope.() -> Unit) = if (side <= 0.dp) content() else Box(Modifier.matchParentSize().padding(horizontal = side), content = content)

/** Out over the [side]s its list keeps free: a header's ground goes to the column's edges. */
internal fun Modifier.overSides(side: Dp): Modifier = if (side <= 0.dp) this else layout { m, k ->
    val more = side.roundToPx()
    val p = m.measure(k.copy(minWidth = k.maxWidth + 2 * more, maxWidth = k.maxWidth + 2 * more))
    layout(k.maxWidth, p.height) { p.place(-more, 0) }
}

/** Where a card has its place in a wide window (px): a task's [beside] the list, from [left] to [right]; a new one's over the list's column, which is [column] wide and which it fills when enlarged. */
@Immutable
data class CardRoom(val beside: Boolean, val left: Float, val right: Float, val column: Float)

/** Null: the window's one column. */
internal fun Columns.cardRoom(px: Float, window: Float, beside: Boolean): CardRoom? = when {
    count == 1 -> null
    beside -> CardRoom(true, (list + PANEL_START).value * px, window - PANEL_END.value * px, list.value * px)
    else -> CardRoom(false, headSide.value * px, (list - headSide).value * px, list.value * px)
}
