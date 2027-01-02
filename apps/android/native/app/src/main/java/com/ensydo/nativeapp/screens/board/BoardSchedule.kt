package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.calendar.ScheduleDayView
import com.ensydo.nativeapp.screens.calendar.minuteClock
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.upcoming.ScheduleDay
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.FingerScrolls
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.rememberColumnRoom

/**
 * The calendars' events as a board's first column, while it isn't by date: Today's, or Upcoming's
 * week under each day's name. Nothing is dropped on it or dragged out of it.
 */
// @feature:views.smart-board @feature:calendars.events-in-today
@Composable
internal fun ScheduleColumn(days: List<ScheduleDay>, cards: Boolean, ui: Chrome, onOpen: (String) -> Unit, modifier: Modifier, page: LazyListState?) {
    val c = LocalColors.current
    val list = rememberLazyListState()
    FingerScrolls(list) { ui.listDragging = it }
    // (+ finds nothing to go beside here: it adds nothing.)
    val room = rememberColumnRoom(ui, "schedule", list, page)
    // Today's one day is the page's own; a week's are named.
    val named = days.size > 1 || days.any { it.days != 0L }
    Column(modifier.fillMaxHeight().testTag("board-schedule")) {
        Column(Modifier.columnBox(cards, list)) {
            HeadingRow(
                stringResource(R.string.schedule),
                folded = false,
                onTap = null,
                modifier = Modifier.testTag("section-schedule"),
                icon = LucidePaths.CalendarDays,
                iconColor = c.mutedForeground,
                background = if (cards) c.cardsColumn else c.background,
            )
            ColumnCards(ui, room, list, cards, Modifier.weight(1f, fill = false)) {
                itemsIndexed(days, key = { _, d -> d.date }, contentType = { _, _ -> "day" }) { i, d ->
                    DayEvents(d, cards, onOpen, Modifier.padding(top = if (i > 0) DAY_GAP else 0.dp), named)
                }
            }
        }
    }
}

/** A day's events in a column: cards like the tasks' while the board shows [cards], else rows. */
@Composable
internal fun DayEvents(day: ScheduleDay, cards: Boolean, onOpen: (String) -> Unit, modifier: Modifier = Modifier, named: Boolean = false) {
    // Only today's day reads the clock: a minute's tick redraws it alone.
    ScheduleDayView(day.date, day.days, day.events.chips, day.events.rows, if (day.days == 0L) minuteClock() else null, onOpen, named, cards, modifier)
}

/** The room between the Schedule's days (the web's gap-2), as Upcoming's list. */
private val DAY_GAP = 8.dp
