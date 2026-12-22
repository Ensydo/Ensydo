package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.outlinedButtonColors

/** "09:00–09:30", "All day", "until Tuesday" (the web's `eventTime`), from what the core worked out. */
@Composable
private fun timeText(t: EventTime): String = when (t) {
    EventTime.AllDay -> stringResource(R.string.calendar_event_all_day)
    is EventTime.Until -> stringResource(R.string.calendar_event_until, dayLabel(t.day, t.days, t.thisYear))
    is EventTime.Between -> "${clock(t.start)}–${clock(t.end)}"
    is EventTime.At -> clock(t.start)
    is EventTime.From -> "${clock(t.start)}–"
    is EventTime.UntilTime -> stringResource(R.string.calendar_event_until, clock(t.end))
}

@Composable
private fun answerText(answer: String): String = stringResource(
    when (answer) {
        "yes" -> R.string.calendar_event_answer_yes
        "no" -> R.string.calendar_event_answer_no
        "maybe" -> R.string.calendar_event_answer_maybe
        else -> R.string.calendar_event_answer_pending
    },
)

/**
 * An event's details in a sheet (the web's `EventDetails`): its calendar's colour and title, when,
 * the calendar, read-only, tentative and the user's answer; the call to join, where, what it says,
 * and its link.
 */
// @feature:calendar.events
@Composable
internal fun EventDetails(e: CalendarEventModel, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val uri = LocalUriHandler.current
    Column(modifier.fillMaxWidth().testTag("event-details"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            val dot = eventLook(c, e.color, false).fill
            Column(Modifier.padding(top = 6.dp, end = 10.dp)) {
                androidx.compose.foundation.layout.Box(Modifier.size(10.dp).background(dot, RoundedCornerShape(2.dp)))
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt(e.title.ifEmpty { stringResource(R.string.untitled) }, Type.sheetTitle, c.foreground, maxLines = 4)
                Txt("${dayLabel(e.date, e.days, e.thisYear)} · ${timeText(e.time)}", Type.body, c.mutedForeground)
                val facts = buildList {
                    add(e.calendar)
                    add(stringResource(R.string.calendar_event_read_only))
                    if (e.tentative) add(stringResource(R.string.calendar_event_tentative))
                    e.answer?.let { add(stringResource(R.string.calendar_event_you, answerText(it))) }
                }
                Txt(facts.joinToString(" · "), Type.xs, c.mutedForeground, Modifier.testTag("event-facts"), maxLines = 3)
            }
        }
        e.joinUrl?.let { link ->
            Button({ uri.openUri(link) }, Modifier.fillMaxWidth().testTag("event-join")) {
                Text(stringResource(R.string.calendar_event_join))
            }
        }
        e.location?.let { Txt(it, Type.body, c.foreground, Modifier.testTag("event-location"), maxLines = 4) }
        e.description?.let { Txt(it, Type.body, c.foreground, Modifier.testTag("event-description"), maxLines = Int.MAX_VALUE) }
        e.url?.let { link ->
            OutlinedButton({ uri.openUri(link) }, Modifier.fillMaxWidth().testTag("event-link"), colors = outlinedButtonColors()) {
                Text(stringResource(R.string.calendar_event_open_link))
            }
        }
    }
}
