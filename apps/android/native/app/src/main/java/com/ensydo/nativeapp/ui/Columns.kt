package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxWithConstraintsScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import kotlin.math.max

/**
 * How the app's window is shared out (A8eExgIn): one column on a phone, the list with the open task beside
 * it from [TWO] wide, and Browse before them from [THREE]. It goes by the window, not the device: an app in split screen has its part of it.
 */
@Immutable
data class Columns(
    val count: Int,
    /** The list's column: all of the window while no task is open. */
    val list: Dp,
    /** The open task's column; 0: none is open beside the list. */
    val task: Dp,
    /** Browse's own column, before the list's; 0: it's the bar's sheet. */
    val browse: Dp = 0.dp,
) {
    /** What the list keeps free on each side so its rows stay readable, and its header so its title and buttons stand over them. */
    val side: Dp get() = if (count == 1) 0.dp else ((list - READABLE) / 2).coerceAtLeast(0.dp)
    val headSide: Dp get() = if (count == 1) 0.dp else ((list - READABLE_HEAD) / 2).coerceAtLeast(0.dp)
}

private val TWO = 600.dp
private val THREE = 1200.dp

/** Browse's column. */
private val BROWSE = 302.dp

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

/** How a window [width] by [height] is shared out. With larger text the columns come later: it needs the room itself. */
fun columnsOf(width: Dp, height: Dp, fontScale: Float, taskOpen: Boolean): Columns {
    val room = width / max(1f, fontScale)
    val count = if (height < LOW || room < TWO) 1 else if (room < THREE) 2 else 3
    if (count == 3) {
        val rest = width - BROWSE
        val task = if (taskOpen) (rest * 0.44f).coerceIn(420.dp, 500.dp) else 0.dp
        return Columns(count, rest - task, task, BROWSE)
    }
    val list = if (count == 1 || !taskOpen) width else (width * 0.47f).coerceIn(300.dp, 480.dp)
    return Columns(count, list, width - list)
}

/** The list's column as its pages see it. */
internal val LocalColumns = compositionLocalOf { Columns(1, 0.dp, 0.dp) }

/** The task open beside the list, in a wide window; null: none. */
internal val LocalBesideTask = compositionLocalOf<String?> { null }

/** How far a page's content, and its header's, stands in from its column's sides. */
@Immutable
internal data class PageSides(val list: Dp = 0.dp, val head: Dp = 0.dp)

internal val LocalPageSides = compositionLocalOf { PageSides() }

/** What's in the list's column: at the window's start, or after Browse's. */
@Composable
internal fun ListColumn(columns: Columns, content: @Composable BoxScope.() -> Unit) = Box(Modifier.padding(start = columns.browse).width(columns.list).fillMaxHeight(), Alignment.TopStart, content = content)

/** What the columns stand on: the header's own shade, and in the list's the page's ground, which its header and sheet are drawn on. */
@Composable
internal fun ColumnsGround(columns: Columns) = Box(Modifier.fillMaxSize().background(rememberSunkTones(PageHead("", emptyList(), LocalColors.current.foreground)).surface)) {
    ListColumn(columns) { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) }
}

/** Browse's own column in a very wide window, on that ground. */
@Composable
internal fun BrowseColumn(columns: Columns, browse: @Composable () -> Unit) {
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + PANEL_TOP
    Box(Modifier.width(columns.browse).fillMaxHeight().padding(start = 2.dp, top = top).testTag("browse-column")) { browse() }
}

/** The pill's sides in a column [width] wide, at least [edge]. */
internal fun pillEdge(width: Dp, edge: Dp, columns: Int): Dp = if (columns == 1) edge else ((width - min(PILL_MAX, width)) / 2).coerceAtLeast(edge)

/** Where a card has its place in a wide window (px): a task's [beside] the list, from [left] to [right]; a new one's over the list's column, which starts at [start], is [column] wide and which it fills when enlarged. */
@Immutable
data class CardRoom(val beside: Boolean, val left: Float, val right: Float, val column: Float, val start: Float = 0f)

/** Null: the window's one column. */
internal fun Columns.cardRoom(px: Float, window: Float, beside: Boolean): CardRoom? = when {
    count == 1 -> null
    beside -> CardRoom(true, (browse + list + PANEL_START).value * px, window - PANEL_END.value * px, list.value * px, browse.value * px)
    else -> CardRoom(false, (browse + headSide).value * px, (browse + list - headSide).value * px, list.value * px, browse.value * px)
}

/** The app's window with its columns: what's in it is given them, and the bar's shape there (beside Browse's column there is no bar). */
@Composable
internal fun WindowColumns(ui: Chrome, modifier: Modifier, content: @Composable BoxWithConstraintsScope.(Columns) -> Unit) = BoxWithConstraints(modifier) {
    // @feature:tasks.open-details
    val columns = columnsOf(maxWidth, maxHeight, LocalDensity.current.fontScale, taskOpen = ui.openTask != null)
    if (ui.columns != columns.count) ui.columns = columns.count
    val across = with(LocalDensity.current) { columns.browse.toPx()..(columns.browse + columns.list).toPx() }.takeIf { columns.count > 1 }
    if (ui.listColumn != across) ui.listColumn = across
    val bar = LocalBarShape.current
    CompositionLocalProvider(LocalColumns provides columns, LocalBesideTask provides ui.openTask?.id.takeIf { columns.count > 1 }, LocalBarShape provides if (columns.browse > 0.dp) bar.copy(height = 0.dp, pill = false) else bar) { content(columns) }
}
