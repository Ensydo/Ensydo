package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.CARD_GAP
import com.ensydo.nativeapp.screens.board.cardBox
import com.ensydo.nativeapp.screens.routines.dayInText
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.screens.today.TodayEvent
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRowDensity
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Video
import com.ensydo.nativeapp.ui.rowFrame
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.FontWeights
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

/*
 * The Schedule's parts (the web's `ScheduleBlock`), drawn the same in Today and Upcoming: an
 * event's row, the "now" line, a day's heading and a day's events.
 */

/** "09:00–10:00", "until 11:00", "all day", "until Tuesday" (the web's `eventTime`), from what the core worked out. */
@Composable
private fun scheduleTime(t: EventTime): String = when (t) {
    EventTime.AllDay -> stringResource(R.string.schedule_all_day)
    is EventTime.Until -> stringResource(R.string.schedule_until, dayInText(t.day, t.days, t.thisYear))
    is EventTime.UntilTime -> stringResource(R.string.schedule_until, clock(t.end))
    is EventTime.Between -> "${clock(t.start)}–${clock(t.end)}"
    is EventTime.At -> clock(t.start)
    is EventTime.From -> "${clock(t.start)}–"
}

/**
 * Whether the "now" line goes above [rows]' [i]th: the first that starts after [now] (the web's:
 * between the events before and after it; the core leaves this line to the shell).
 */
internal fun nowBefore(rows: List<TodayEvent>, i: Int, now: Long): Boolean =
    rows[i].startMs > now && (i == 0 || rows[i - 1].startMs <= now)

/**
 * An event's row, like a task's: its calendar's dot where the checkbox would be (hollow when it's
 * marked free), the title, a camera for a call, the time at its end; past ones faint and struck
 * through. A tap opens its details. [tag] tells it apart where it shows on two days.
 */
// @feature:calendars.events-in-today
@Composable
internal fun EventRowView(e: TodayEvent, onOpen: (String) -> Unit, tag: String = e.key) {
    val c = LocalColors.current
    val density = LocalRowDensity.current
    val tone = c.tone(e.color) ?: c.tone("blue")!!
    Box(
        Modifier
            .fillMaxWidth()
            .rowFrame()
            .tap { onOpen(e.key) }
            .testTag("event-$tag")
            .padding(start = 8.dp, end = 8.dp, top = density.top, bottom = density.bottom)
            .alpha(if (e.past) PAST_ALPHA else 1f),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(30.dp), contentAlignment = Alignment.CenterStart) {
                val dot = Modifier.padding(start = 4.dp).size(8.dp)
                if (e.free) {
                    Box(dot.border(1.dp, tone.fill, CircleShape))
                } else {
                    Box(dot.background(tone.fill, CircleShape))
                }
            }
            BasicText(
                e.title.ifEmpty { stringResource(R.string.untitled) },
                Modifier.weight(1f),
                style = Type.rowTitle.copy(
                    color = c.foreground,
                    textDecoration = if (e.past) TextDecoration.LineThrough else null,
                ),
                maxLines = atLarge(),
                overflow = TextOverflow.Ellipsis,
            )
            if (e.joinUrl != null) Ico(LucidePaths.Video, c.mutedForeground, 14.dp, modifier = Modifier.padding(start = 6.dp))
            Txt(
                scheduleTime(e.time),
                Type.xs.copy(fontFeatureSettings = "tnum"),
                c.mutedForeground,
                Modifier.padding(start = 8.dp).testTag("event-time-$tag"),
            )
        }
    }
}

/**
 * An event on a board's card: its calendar's colour down its side (hollow when it's marked free),
 * the title, the time under it, a camera for a call; else as its row ([EventRowView]).
 */
// @feature:calendars.events-in-today @feature:board.cards
@Composable
private fun EventCardView(e: TodayEvent, onOpen: (String) -> Unit, tag: String) {
    val c = LocalColors.current
    val density = LocalRowDensity.current
    val tone = c.tone(e.color) ?: c.tone("blue")!!
    Row(
        Modifier
            .fillMaxWidth()
            .cardBox(true)
            .tap { onOpen(e.key) }
            .testTag("event-$tag")
            .height(IntrinsicSize.Min)
            .padding(start = 8.dp, end = 12.dp, top = density.top, bottom = density.bottom)
            .alpha(if (e.past) PAST_ALPHA else 1f),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val bar = Modifier.width(4.dp).fillMaxHeight()
        val round = RoundedCornerShape(2.dp)
        Box(if (e.free) bar.border(1.dp, tone.fill, round) else bar.background(tone.fill, round))
        Column(Modifier.padding(start = 10.dp).weight(1f)) {
            BasicText(
                e.title.ifEmpty { stringResource(R.string.untitled) },
                style = Type.rowTitle.copy(
                    color = c.foreground,
                    textDecoration = if (e.past) TextDecoration.LineThrough else null,
                ),
                maxLines = atLarge(2),
                overflow = TextOverflow.Ellipsis,
            )
            Txt(scheduleTime(e.time), Type.xs.copy(fontFeatureSettings = "tnum"), c.mutedForeground, Modifier.testTag("event-time-$tag"))
        }
        if (e.joinUrl != null) Ico(LucidePaths.Video, c.mutedForeground, 14.dp, modifier = Modifier.padding(start = 6.dp))
    }
}

/** The "now" line under the titles ([cards]: as wide as the cards), in Today's colour. */
@Composable
internal fun NowLine(cards: Boolean = false) {
    Box(
        Modifier
            .fillMaxWidth()
            .then(if (cards) Modifier.padding(horizontal = 4.dp) else Modifier.padding(start = 8.dp + 8.dp + 30.dp, end = 16.dp))
            .height(2.dp)
            .background(LocalColors.current.today, RoundedCornerShape(1.dp))
            .testTag("schedule-now"),
    )
}

/**
 * A day of Upcoming's Schedule: its heading ("Today", "Tomorrow", the weekday: `dayLabel` of the
 * core's [date] and [days]), those over the whole day, then its rows; with [now] (today), the
 * "now" line before the first that starts after it.
 */
// @feature:calendars.events-in-today
@Composable
internal fun ScheduleDayView(
    date: String,
    days: Long,
    chips: List<TodayEvent>,
    rows: List<TodayEvent>,
    now: Long?,
    onOpen: (String) -> Unit,
    /** Under its own name; else (Upcoming by date) under a heading of the tasks'. */
    named: Boolean = true,
    /** On a board that shows cards: each event is one. */
    cards: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().testTag("schedule-day-$date"), Arrangement.spacedBy(if (cards) CARD_GAP else 0.dp)) {
        if (named) {
            // (A week's days are all this year's: the weekday names them.)
            Txt(
                dayLabel(date, days, thisYear = true),
                DAY_HEADING,
                c.mutedForeground,
                (if (cards) Modifier.padding(horizontal = 4.dp) else Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp)).semantics { heading() },
            )
        }
        chips.forEach { e -> EventOnDay(e, cards, onOpen, "$date/${e.key}") }
        rows.forEachIndexed { i, e ->
            if (now != null && nowBefore(rows, i, now)) NowLine(cards)
            EventOnDay(e, cards, onOpen, "$date/${e.key}")
        }
    }
}

@Composable
private fun EventOnDay(e: TodayEvent, cards: Boolean, onOpen: (String) -> Unit, tag: String) =
    if (cards) EventCardView(e, onOpen, tag) else EventRowView(e, onOpen, tag)

/** The time now (ms), moved on at each minute's start (the web's once a minute): the "now" line's. */
@Composable
internal fun minuteClock(): Long {
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(MINUTE_MS - System.currentTimeMillis() % MINUTE_MS)
            value = System.currentTimeMillis()
        }
    }
    return now
}

/** The Schedule's key among a page's sections. */
internal const val SCHEDULE_GROUP = "schedule"

private const val MINUTE_MS = 60_000L

/** Event [key]'s details while its sheet is open: held with [hold], let go with [release]. */
@Composable
internal fun heldEvent(
    key: String,
    hold: (String) -> StateFlow<ScreenState<CalendarEventModel>>,
    release: (String) -> Unit,
): ScreenState<CalendarEventModel> {
    var state by remember(key) { mutableStateOf<StateFlow<ScreenState<CalendarEventModel>>?>(null) }
    DisposableEffect(key) {
        state = hold(key)
        onDispose { release(key) }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** A day's heading in the Schedule (the web's text-xs, medium). */
private val DAY_HEADING = Type.xs.copy(fontWeight = FontWeights.fontMedium)

/** A past event: faint (the web's 55 %). */
private const val PAST_ALPHA = 0.55f
