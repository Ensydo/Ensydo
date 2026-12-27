package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.gestures.DraggableState
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.segmentColors
import com.ensydo.nativeapp.ui.segmentTrack
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import com.ensydo.nativeapp.ui.Type

/** Room for a routine's name, then a day's column (28 dp and its gap): `tableDays`' 11 rem and 2 rem. */
internal val NAME_ROOM = 176.dp
internal val COLUMN = 32.dp

/** A day's mark, and the gap between two. */
internal val DAY = 28.dp
private val GAP = COLUMN - DAY

/** The days beside the names in [width] (`tableDays`' fit): at least 5. */
internal fun daysFitting(width: Dp): Int = ((width - NAME_ROOM) / COLUMN).toInt().coerceAtLeast(5)

/** The table's [days] (today the last) and how many of them [shown]; the rest are moved into view sideways. */
@Immutable
internal data class TableDays(val days: Int, val shown: Int) {
    /** More days than show: the window pans. */
    val pans: Boolean get() = days > shown

    /** The window's width: [shown] columns. */
    val window: Dp get() = COLUMN * shown - GAP
}

/**
 * The table's days for [width] (`routines-days.ts` `tableDays`): the core's [days] for the Days
 * [choice]; Auto shows as many of them as fit and pans none, a number all of them, those that
 * don't fit in a window that pans.
 */
internal fun tableDays(choice: RoutinesDays, days: Int, width: Dp): TableDays {
    val fit = daysFitting(width)
    if (choice == RoutinesDays.Auto) return minOf(days, fit, 14).let { TableDays(it, it) }
    return TableDays(days, minOf(days, fit))
}

/**
 * How far the table's day windows are moved (`daysPan`): [shift] px towards earlier days, 0 with
 * today at the right edge, at most [max]. One for the header and every row, so they move together;
 * read in their layers, so a move redraws them without composing or allocating. [column] is a
 * day's column in px: [saver] keeps the shift in columns with its Days [choice], so a rotation or
 * a new process shows the same days, at any density.
 */
@Stable
internal class DaysPan(private var column: Float, start: Float = 0f, choice: String? = null) {
    var shift by mutableFloatStateOf(start)
        private set

    /** The columns that don't fit, in px; until [reach] says, any (a window draws only as far as its own days go: [within]). */
    var max by mutableFloatStateOf(Float.POSITIVE_INFINITY)
        private set

    /** The Days it's for (the core's name); null until the page is known. */
    var choice = choice
        private set

    /** A sideways drag: right (positive) goes to earlier days, as a scroller does. */
    val drag = DraggableState { by(it) }

    fun by(dx: Float) {
        shift = (shift + dx).coerceIn(0f, max)
    }

    /** The page's Days: another than the pan's starts again at today. */
    fun pick(choice: String) {
        if (this.choice != null && this.choice != choice) shift = 0f
        this.choice = choice
    }

    /** A new reach (a wider page, a rotation) and a day's [column] px (another density): the same days stay, as far as they go. */
    fun reach(px: Float, column: Float = this.column) {
        if (column != this.column) {
            shift = shift / this.column * column
            this.column = column
        }
        max = px.coerceAtLeast(0f)
        shift = shift.coerceIn(0f, max)
    }

    /** The shift as far as [reach] px go: what a window draws, so a reach not set yet never shows. */
    fun within(reach: Float) = shift.coerceIn(0f, reach.coerceAtLeast(0f))

    /** The whole columns moved, as far as [reach] px go. */
    fun columns(reach: Float) = (within(reach) / column).toInt()

    companion object {
        /** Kept as its Days and the columns moved; restored at [column] px a column. */
        fun saver(column: Float) = listSaver<DaysPan, Any>(
            save = { listOf(it.choice.orEmpty(), it.shift / it.column) },
            restore = { DaysPan(column, (it[1] as Float) * column, (it[0] as String).ifEmpty { null }) },
        )
    }
}

/**
 * The table's pan, kept over a rotation and a new process. Another Days [choice] starts again at
 * today, in the same composition (no frame drawn with the old pan); while the page isn't known
 * ([choice] null, loading after a new process) or shows no table ([reach] null) it's kept as it
 * is, so Table → Week → Table shows the same days again, as a page left and come back to does.
 * [reach] (px) is set before the frame is drawn.
 */
@Composable
internal fun rememberDaysPan(choice: String?, reach: Float?): DaysPan {
    val column = with(LocalDensity.current) { COLUMN.toPx() }
    val pan = rememberSaveable(saver = DaysPan.saver(column)) { DaysPan(column) }
    if (choice != null) pan.pick(choice)
    SideEffect { if (reach != null) pan.reach(reach, column) }
    return pan
}

/** The px [table]'s days that don't fit take. */
@Composable
private fun reachOf(table: TableDays): Float = with(LocalDensity.current) { COLUMN.toPx() } * (table.days - table.shown)

/** Columns composed beyond each side of the window, so a move shows no gap before they're composed again. */
private const val MARGIN = 2

/**
 * A row's days, or the header's, in the table's window: [day] draws the day `back` days back
 * (today 0), today at the window's right edge; more than fit move sideways with [pan] (a swipe on
 * them; a vertical one scrolls the page, and the system's back gesture keeps the screen's edge).
 * Only the days in view and a few beside them are composed, again as a column is crossed. TalkBack
 * moves them with [daysActions], on a node it can focus.
 */
// @feature:habits.table-swipe-days
@Composable
internal fun DaysWindow(table: TableDays, pan: DaysPan?, tag: String = "routine-days-window", day: @Composable (back: Int) -> Unit) {
    if (pan == null || !table.pans) {
        Box(Modifier.width(table.window).sideways(), contentAlignment = Alignment.CenterEnd) {
            Box(Modifier.wrapContentWidth(Alignment.End, unbounded = true)) { Days(table.days - 1, 0, day) }
        }
        return
    }
    val reach = reachOf(table)
    // Composed again per column crossed, not at every move.
    val at by remember(pan, reach) { derivedStateOf { pan.columns(reach) } }
    Box(
        Modifier
            .width(table.window)
            .sideways()
            .draggable(pan.drag, Orientation.Horizontal)
            .testTag(tag),
        contentAlignment = Alignment.CenterEnd,
    ) {
        Box(Modifier.wrapContentWidth(Alignment.End, unbounded = true).graphicsLayer { translationX = pan.within(reach) }) {
            Days(minOf(table.days - 1, at + table.shown + MARGIN), maxOf(0, at - MARGIN), day)
        }
    }
}

/** The days [to] back to [from] back, oldest first: [from]'s right edge [from] columns left of the window's. */
@Composable
private fun Days(to: Int, from: Int, day: @Composable (back: Int) -> Unit) {
    Row(Modifier.padding(end = COLUMN * from), horizontalArrangement = Arrangement.spacedBy(GAP)) {
        for (back in to downTo from) key(back) { day(back) }
    }
}

/**
 * TalkBack's Earlier days and Later days, a window's worth at a time, for a node it can focus (a
 * row's name: the window itself is no stop); none while the days fit.
 */
// @feature:habits.table-swipe-days
@Composable
internal fun daysActions(table: TableDays, pan: DaysPan?): List<CustomAccessibilityAction> {
    if (pan == null || !table.pans) return emptyList()
    val reach = reachOf(table)
    val page = with(LocalDensity.current) { COLUMN.toPx() } * table.shown
    val earlier = stringResource(R.string.routines_days_earlier)
    val later = stringResource(R.string.routines_days_later)
    // Composed again only at the ends, not at every move.
    val canEarlier by remember(pan, reach) { derivedStateOf { pan.within(reach) < reach } }
    val canLater by remember(pan, reach) { derivedStateOf { pan.within(reach) > 0f } }
    return remember(pan, page, earlier, later, canEarlier, canLater) {
        listOfNotNull(
            if (canEarlier) CustomAccessibilityAction(earlier) { pan.by(page); true } else null,
            if (canLater) CustomAccessibilityAction(later) { pan.by(-page); true } else null,
        )
    }
}

/** A row's day's date, for tests: which day a mark is, wherever it's laid. */
internal val DayDate = SemanticsPropertyKey<String>("DayDate")
internal var SemanticsPropertyReceiver.dayDate by DayDate

/**
 * Clipped sideways only: rings above and below still show. A layer's clip, so the days laid out
 * beyond the window's sides (over the routine's name) take no taps either: hit-testing stops at
 * the outline too.
 */
private fun Modifier.sideways() = clip(Sideways)

/** The window's width, and its height again above and below. */
private object Sideways : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rectangle(Rect(0f, -size.height, size.width, size.height * 2))
}

/** The View menu's Days (`RoutinesViewChoices.svelte`): Auto, 7, 14 or 30, as segments (stock M3, [Choice]'s look). */
// @feature:habits.table-swipe-days
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RoutinesDaysChoice(on: RoutinesDays, onPick: (RoutinesDays) -> Unit) {
    val c = LocalColors.current
    val auto = stringResource(R.string.view_days_auto)
    // A least width of its own (the menu asks its items' sizes first), then as wide as the menu's widest row.
    Column(Modifier.widthIn(min = if (LocalDensity.current.fontScale > 1f) 280.dp else 232.dp).fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
        Txt(stringResource(R.string.view_days), Type.label, c.mutedForeground, Modifier.padding(bottom = 6.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().segmentTrack().testTag("routines-view-days")) {
            for (d in RoutinesDays.entries) {
                SegmentedButton(
                    selected = d == on,
                    onClick = { if (d != on) onPick(d) },
                    shape = CircleShape,
                    modifier = Modifier.testTag("routines-view-days-" + d.core),
                    icon = {},
                    colors = segmentColors(),
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                ) { Txt(if (d == RoutinesDays.Auto) auto else d.core, Type.row, if (d == on) c.foreground else c.mutedForeground, maxLines = 1) }
            }
        }
    }
}
