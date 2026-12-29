package com.ensydo.nativeapp.screens.calendar

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.Columns
import com.ensydo.nativeapp.ui.LocalBesideTask
import com.ensydo.nativeapp.ui.LocalColors

/** How many days a page of the view shows: Week beside an open task, or in a window too narrow for it, only as many as fit (a phone's has all seven, as ever). */
// @feature:calendar.views
internal fun CalendarRange.fit(columns: Columns): Int = when {
    this != CalendarRange.Week || columns.count == 1 -> count
    columns.list < 440.dp -> 3
    columns.list < 620.dp -> 5
    else -> count
}

/**
 * Keeps the days in view as [fit] changes: a week cut down to the days round the task just opened,
 * and the week again when it's closed.
 */
internal class DaysFit(var range: CalendarRange, var count: Int) {
    /** The run in view, once it's read. */
    var shown: () -> CalendarDaysModel? = { null }

    private class Cut(val count: Int, val from: String?, val to: String?)

    private var cut: Cut? = null

    /** The view now shows [now] days of [view]: true, with where its run starts (null: today) told to [start], when it has to move for it. */
    fun turn(view: CalendarRange, now: Int, open: String?, start: (String?) -> Unit): Boolean {
        if (view == range && now == count) return false
        val was = count
        val run = if (view == range) shown() else null
        range = view
        count = now
        if (run == null) {
            cut = null
            return false
        }
        val back = cut?.takeIf { it.count == now && startOf(run, was) == it.to }
        val to = if (back != null) back.from else refit(run, now, open)
        cut = if (now < was) Cut(was, startOf(run, was), to) else null
        start(to)
        return true
    }
}

/** [run]'s start as the calendar's anchor: null for the one today's is in. */
private fun startOf(run: CalendarDaysModel, count: Int): String? =
    run.from.takeUnless { it == run.today || count == CalendarRange.Week.count && run.days.any { d -> d.today } }

/** Where a run of [count] days starts so that it shows what [run] did: today if it's there, and the [open] task's day in any case. Null: today. */
internal fun refit(run: CalendarDaysModel, count: Int, open: String?): String? {
    val dates = run.days.map { it.date }
    val today = dates.indexOf(run.today).coerceAtLeast(0)
    val task = open?.let { run.dayOf(it) } ?: -1
    val at = if (count >= dates.size || task < 0 || task in today until today + count) today else minOf(task, dates.size - count)
    return dates.getOrNull(at)?.takeIf { it != run.today }
}

/** The day of the run task [id] is on (its first); null: none. */
private fun CalendarDaysModel.dayOf(id: String): Int? =
    days.indexOfFirst { d -> d.blocks.any { it.item.taskId == id } || d.untimed.any { it.taskId == id } }.takeIf { it >= 0 }
        ?: bars.firstOrNull { it.taskId == id }?.start

/** Whether task [id] is the one open beside the calendar. */
@Composable
internal fun isBeside(id: String?): Boolean = id != null && LocalBesideTask.current == id

/** The ring round the task open beside the calendar, [gap] away from it: outside it, so nothing in it moves. */
@Composable
internal fun Modifier.besideRing(id: String?, radius: Dp, gap: Dp = 0.dp): Modifier {
    if (!isBeside(id)) return this
    val c = LocalColors.current
    val ring = c.today
    val sheet = c.background
    return drawBehind {
        around(ring, gap + 2.dp, radius)
        if (gap > 0.dp) around(sheet, gap, radius)
    }
}

private fun DrawScope.around(color: Color, by: Dp, radius: Dp) {
    val d = by.toPx()
    drawRoundRect(color, Offset(-d, -d), Size(size.width + 2 * d, size.height + 2 * d), CornerRadius(radius.toPx() + d))
}
