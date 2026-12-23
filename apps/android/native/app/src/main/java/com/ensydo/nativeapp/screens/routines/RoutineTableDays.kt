package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.gestures.DraggableState
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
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
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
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

/** The days that fit beside the names in [width], Auto's: 5 to 14. */
internal fun daysThatFit(width: Dp): Int = daysFitting(width).coerceAtMost(14)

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
 * read in their layers, so a move redraws them without composing or allocating.
 */
@Stable
internal class DaysPan {
    var shift by mutableFloatStateOf(0f)
        private set

    /** The columns that don't fit, in px. */
    var max by mutableFloatStateOf(0f)
        private set

    /** A sideways drag: right (positive) goes to earlier days, as a scroller does. */
    val drag = DraggableState { by(it) }

    fun by(dx: Float) {
        shift = (shift + dx).coerceIn(0f, max)
    }

    /** A new reach: what's still in it stays (a wider page), [restart] goes back to today (another choice). */
    fun reach(px: Float, restart: Boolean) {
        max = px.coerceAtLeast(0f)
        shift = if (restart) 0f else shift.coerceIn(0f, max)
    }
}

/**
 * A row's days, or the header's, in the table's window: [content] lays out all of [table]'s days,
 * today at the window's right edge; more than fit move sideways with [pan] (a swipe on them; a
 * vertical one scrolls the page, and the system's back gesture keeps the screen's edge). TalkBack
 * gets Earlier days and Later days, a window's worth at a time.
 */
// @feature:habits.table-swipe-days
@Composable
internal fun DaysWindow(table: TableDays, pan: DaysPan?, tag: String = "routine-days-window", content: @Composable RowScope.() -> Unit) {
    val days = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(GAP), content = content)
    }
    if (pan == null || !table.pans) {
        Box(Modifier.width(table.window).sideways(), contentAlignment = Alignment.CenterEnd) {
            Box(Modifier.wrapContentWidth(Alignment.End, unbounded = true)) { days() }
        }
        return
    }
    val page = with(LocalDensity.current) { COLUMN.toPx() } * table.shown
    val earlier = stringResource(R.string.routines_days_earlier)
    val later = stringResource(R.string.routines_days_later)
    // Composed again only at the ends, not at every move.
    val canEarlier by remember(pan) { derivedStateOf { pan.shift < pan.max } }
    val canLater by remember(pan) { derivedStateOf { pan.shift > 0f } }
    Box(
        Modifier
            .width(table.window)
            .sideways()
            .draggable(pan.drag, Orientation.Horizontal)
            .semantics {
                customActions = listOfNotNull(
                    if (canEarlier) CustomAccessibilityAction(earlier) { pan.by(page); true } else null,
                    if (canLater) CustomAccessibilityAction(later) { pan.by(-page); true } else null,
                )
            }
            .testTag(tag),
        contentAlignment = Alignment.CenterEnd,
    ) {
        Box(Modifier.wrapContentWidth(Alignment.End, unbounded = true).graphicsLayer { translationX = pan.shift }) { days() }
    }
}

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
    // A set width and no measuring by width (as Choice's row does): the menu asks its items' sizes first.
    Column(Modifier.width(232.dp).padding(horizontal = 12.dp, vertical = 6.dp)) {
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
