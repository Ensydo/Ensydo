package com.ensydo.nativeapp.screens.calendar

import android.content.res.Resources
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import com.ensydo.nativeapp.R
import java.time.LocalDate

// What a drag does on Day and 3 days, as TalkBack's (and switch access's) actions on a task's
// block or all-day chip: each names where the task goes. The core's events are the drag's own.

private const val DAY = 24 * 60
private const val QUARTER = 15

/** Where an all-day task goes on the hours; from there it's moved as any block. */
private const val FIRST_HOUR = 9 * 60

/** The times a block starting at [start] can go to: the hour before, the quarters around it, the hour after, at the quarter the core snaps them to. */
internal fun timesAround(start: Int): List<Int> = listOf(
    start - 60,
    (start - 1).floorDiv(QUARTER) * QUARTER,
    (start / QUARTER + 1) * QUARTER,
    start + 60,
).filter { it in 0..DAY - QUARTER }.map(::shown).distinct()

/** The ends a block can get: the quarters around its end, as the core snaps them, a quarter hour after its start at least. */
internal fun endsAround(b: DayBlock): List<Int> {
    val end = if (b.point) b.start else b.end
    val least = b.start + QUARTER
    val later = maxOf(end + 1, least)
    return listOf((end - 1).floorDiv(QUARTER) * QUARTER, (later + QUARTER - 1) / QUARTER * QUARTER).filter { it in least..DAY - QUARTER }
}

private fun dayName(date: LocalDate, r: Resources): String =
    "${date.dayOfWeek.getDisplayName(java.time.format.TextStyle.SHORT, r.configuration.locales[0])} ${date.dayOfMonth}"

/** The day before and after [date], as actions: the task keeps its time, and TalkBack says where it went (its block is gone from here). */
private fun dayMoves(r: Resources, view: View, id: String, date: String, moveToDay: (String, String) -> Unit) =
    listOf(-1L, 1L).map { by ->
        val to = LocalDate.parse(date).plusDays(by)
        val name = dayName(to, r)
        CustomAccessibilityAction(r.getString(R.string.calendar_move_to, name)) {
            moveToDay(id, to.toString())
            view.say(r.getString(R.string.calendar_moved_to, name))
            true
        }
    }

@Suppress("DEPRECATION") // What left the screen has no node whose live region could say it.
private fun View.say(words: String) = announceForAccessibility(words)

/** A task's block [b] on [date]: another time, the days beside it, all day, or another end. */
// @feature:calendar.drag-move
@Composable
internal fun blockMoves(b: DayBlock, date: String, onMove: (String, String, Int?) -> Unit, onResize: (String, Int) -> Unit): List<CustomAccessibilityAction> {
    val id = b.item.taskId?.takeIf { b.item.kind == ItemKind.Task } ?: return emptyList()
    val r = LocalContext.current.resources
    val view = LocalView.current
    val move by rememberUpdatedState(onMove)
    val resize by rememberUpdatedState(onResize)
    val toDay by rememberUpdatedState(LocalMoveToDay.current)
    val starts = timesAround(b.start).map { it to clock(it) }
    val stops = endsAround(b).map { it to clock(it) }
    return remember(id, date, starts, stops, r, view) {
        val times = starts.map { (at, name) ->
            CustomAccessibilityAction(r.getString(R.string.calendar_move_to, name)) { move(id, date, at); true }
        }
        val allDay = CustomAccessibilityAction(r.getString(R.string.calendar_move_all_day)) {
            move(id, date, null)
            view.say(r.getString(R.string.calendar_moved_all_day))
            true
        }
        val ends = stops.map { (at, name) ->
            CustomAccessibilityAction(r.getString(R.string.calendar_end_at, name)) { resize(id, at); true }
        }
        times + dayMoves(r, view, id, date) { task, day -> toDay(task, day) } + allDay + ends
    }
}

/** A task's all-day chip on [date]: the days beside it, or onto the hours. */
// @feature:calendar.drag-move
@Composable
internal fun chipMoves(item: MonthItem, date: String, onMove: (String, String, Int?) -> Unit): List<CustomAccessibilityAction> {
    val id = item.taskId?.takeIf { item.kind == ItemKind.Task } ?: return emptyList()
    val r = LocalContext.current.resources
    val view = LocalView.current
    val move by rememberUpdatedState(onMove)
    val toDay by rememberUpdatedState(LocalMoveToDay.current)
    val time = clock(FIRST_HOUR)
    return remember(id, date, time, r, view) {
        dayMoves(r, view, id, date) { task, day -> toDay(task, day) } +
            CustomAccessibilityAction(r.getString(R.string.calendar_move_to, time)) {
                move(id, date, FIRST_HOUR)
                view.say(r.getString(R.string.calendar_moved_to, time))
                true
            }
    }
}
