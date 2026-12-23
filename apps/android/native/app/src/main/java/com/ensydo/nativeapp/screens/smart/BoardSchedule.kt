package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.calendar.EventRowView
import com.ensydo.nativeapp.screens.calendar.NowLine
import com.ensydo.nativeapp.screens.calendar.ScheduleDayView
import com.ensydo.nativeapp.screens.calendar.minuteClock
import com.ensydo.nativeapp.screens.calendar.nowBefore
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.CalendarDays

/**
 * The calendars' events above a smart view's board (the web's `ScheduleBlock` over the columns, in
 * its box of at most 30vh that scrolls on its own): Today's day ([SmartBoardModel.dayEvents]) or
 * Upcoming's week by day ([SmartBoardModel.weekEvents]), under a Schedule heading, as their lists
 * show them; at most [MAX_SHARE] of the screen's height, scrolled on their own, so the columns
 * under them stay in place. Nothing when there are none.
 */
// @feature:views.smart-board
@Composable
internal fun BoardSchedule(model: SmartBoardModel, onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val day = model.dayEvents?.takeIf { it.count > 0 }
    val week = model.weekEvents?.takeIf { it.count > 0 }
    if (day == null && week == null) return
    val most = LocalConfiguration.current.screenHeightDp.dp * MAX_SHARE
    Column(
        modifier
            .fillMaxWidth()
            .heightIn(max = most)
            .verticalScroll(rememberScrollState())
            .testTag("board-schedule"),
    ) {
        HeadingRow(
            stringResource(R.string.schedule),
            folded = false,
            onTap = null,
            modifier = Modifier.testTag("section-schedule"),
            icon = LucidePaths.CalendarDays,
            iconColor = LocalColors.current.mutedForeground,
        )
        if (day != null) {
            val now = minuteClock()
            day.chips.forEach { EventRowView(it, onOpen) }
            day.rows.forEachIndexed { i, e ->
                if (nowBefore(day.rows, i, now)) NowLine()
                EventRowView(e, onOpen)
            }
        }
        week?.days?.forEachIndexed { i, d ->
            Box(Modifier.padding(top = if (i > 0) DAY_GAP else 0.dp)) {
                // Only today's day reads the clock: a minute's tick redraws it alone.
                ScheduleDayView(d.date, d.days, d.events.chips, d.events.rows, if (d.days == 0L) minuteClock() else null, onOpen)
            }
        }
    }
}

/** The room between the Schedule's days (the web's gap-2), as Upcoming's list. */
private val DAY_GAP = 8.dp

/** The most of the screen's height the events take (the web's `max-h-[30vh]`). */
private const val MAX_SHARE = 0.3f
