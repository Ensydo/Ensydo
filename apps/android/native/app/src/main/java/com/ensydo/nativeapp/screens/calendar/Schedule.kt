package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.screens.today.TodayEvent
import com.ensydo.nativeapp.ui.Edge
import com.ensydo.nativeapp.ui.GROUP_MARGIN
import com.ensydo.nativeapp.ui.Grounded
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalGroupLook
import com.ensydo.nativeapp.ui.LocalRowDensity
import com.ensydo.nativeapp.ui.LocalRowGround
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.groundFill
import com.ensydo.nativeapp.ui.groupPlace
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
    is EventTime.Until -> stringResource(R.string.schedule_until, dayLabel(t.day, t.days, t.thisYear))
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

/** The "now" line under the titles, in Today's colour. */
@Composable
internal fun NowLine() {
    // Between two of a group's rows: the same room under it as over it, across the group.
    val look = LocalGroupLook.current
    val ground = LocalRowGround.current?.takeIf { it.look.line }
    Box(
        Modifier
            .then(if (ground != null) Modifier.groundFill(ground, ground.tint.fill) else Modifier)
            .then(if (look != null) Modifier.padding(start = GROUP_MARGIN, end = GROUP_MARGIN, bottom = look.gap) else Modifier)
            .fillMaxWidth()
            .padding(start = 8.dp + 8.dp + 30.dp, end = 16.dp)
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
    groups: PageGroups? = null,
    /**
     * The group the events are part of: null, a day of the Schedule's, under its own name; else
     * a day's group among the tasks (Upcoming by date), under the group's heading ([DayInGroup]).
     */
    inGroup: DayInGroup? = null,
) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("schedule-day-$date")) {
        if (inGroup == null) {
            // (A week's days are all this year's: the weekday names them.)
            Txt(
                dayLabel(date, days, thisYear = true),
                DAY_HEADING,
                c.mutedForeground,
                Modifier.padding(start = if (groups != null) 24.dp else 16.dp, end = 16.dp, top = 4.dp).semantics { heading() },
            )
        }
        // In groups each day is one, under its name.
        val group = inGroup?.key ?: SCHEDULE_GROUP
        val size = inGroup?.size ?: (chips.size + rows.size)
        val headed = inGroup?.headed == true
        if (groups != null && inGroup == null) Spacer(Modifier.height(6.dp))
        chips.forEachIndexed { i, e -> Grounded(groups, group, groupPlace(i, size, headed)) { EventRowView(e, onOpen, "$date/${e.key}") } }
        rows.forEachIndexed { i, e ->
            if (now != null && nowBefore(rows, i, now)) Grounded(groups, group, BETWEEN) { NowLine() }
            Grounded(groups, group, groupPlace(chips.size + i, size, headed).afterLine(now != null && nowBefore(rows, i, now))) { EventRowView(e, onOpen, "$date/${e.key}") }
        }
    }
}

/** A day's events in a group among the tasks: its [key], its rows' count with the events' ([size]), whether a heading stands on it ([headed]). */
internal class DayInGroup(val key: String, val size: Int, val headed: Boolean)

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

/** The "now" line's place, between two events. */
internal val BETWEEN = GroupPlace(Edge.Inner, Edge.Inner)

/** The place of the event under the "now" line ([under]): that line parts it from the one above, so no hairline does. */
internal fun GroupPlace.afterLine(under: Boolean) = if (under) copy(line = false) else this

/** The events' group among a page's (P8CiNqqg). */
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
