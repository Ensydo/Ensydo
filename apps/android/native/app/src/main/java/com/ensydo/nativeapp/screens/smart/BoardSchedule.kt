package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.ui.Modifier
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
 * The calendars' events above a smart view's board (the web's `ScheduleBlock` over the columns):
 * Today's day ([SmartBoardModel.dayEvents]) or Upcoming's week by day
 * ([SmartBoardModel.weekEvents]), under a Schedule heading, as their lists show them; nothing
 * when there are none. They scroll away with the page, the columns under them.
 */
// @feature:views.smart-board
internal fun LazyListScope.boardSchedule(model: SmartBoardModel, onOpen: (String) -> Unit) {
    val day = model.dayEvents?.takeIf { it.count > 0 }
    val week = model.weekEvents?.takeIf { it.count > 0 }
    if (day == null && week == null) return
    item(key = "head:schedule", contentType = "head") {
        HeadingRow(
            stringResource(R.string.schedule),
            folded = false,
            onTap = null,
            modifier = Modifier.testTag("section-schedule"),
            icon = LucidePaths.CalendarDays,
            iconColor = LocalColors.current.mutedForeground,
        )
    }
    if (day != null) {
        item(key = "schedule:day", contentType = "schedule-day") {
            val now = minuteClock()
            Column {
                day.chips.forEach { EventRowView(it, onOpen) }
                day.rows.forEachIndexed { i, e ->
                    if (nowBefore(day.rows, i, now)) NowLine()
                    EventRowView(e, onOpen)
                }
            }
        }
    }
    week?.days?.forEachIndexed { i, d ->
        item(key = "schedule:" + d.date, contentType = "schedule-day") {
            Box(Modifier.padding(top = if (i > 0) DAY_GAP else 0.dp)) {
                // Only today's day reads the clock: a minute's tick redraws it alone.
                ScheduleDayView(d.date, d.days, d.events.chips, d.events.rows, if (d.days == 0L) minuteClock() else null, onOpen)
            }
        }
    }
}

/** The room between the Schedule's days (the web's gap-2), as Upcoming's list. */
private val DAY_GAP = 8.dp
