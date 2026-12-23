package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.SkipForward
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import java.time.YearMonth
import java.time.format.DateTimeFormatter

/**
 * A routine's month at the foot of its details (`HabitHistory.svelte` `mode="month"`): the month's
 * name with ‹ and › (the core's `prev` and `next`), the weekdays, and each day round, filled by how
 * it went, with its number; skipped days have the skip mark, a chore's done days in a list the face
 * of whom it's credited to. A tap on a past day cycles it or opens its Add sheet, as the core says
 * ([onDay]). The hint under it, the touch words.
 */
// @feature:habits.past-days
@Composable
fun RoutineMonth(
    state: ScreenState<RoutineMonthModel>,
    name: String,
    ink: RoutineInk,
    onMonth: (String) -> Unit,
    onDay: (date: String, tap: MonthTap) -> Unit,
) {
    val c = LocalColors.current
    // The month shown while the next one loads (‹ and › show a new key), so it doesn't blink;
    // a month that's missing or failed shows nothing. (Not state: keeping it draws nothing.)
    val last = remember { Last() }
    val ready = (state as? ScreenState.Ready)?.model
    SideEffect { if (ready != null) last.model = ready }
    val m = ready ?: last.model.takeIf { state is ScreenState.Loading } ?: return
    Column(Modifier.fillMaxWidth().testTag("routine-month"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (m.nav) {
            // The name and the arrows in the routine's colour (the web's history takes its parent's).
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(monthName(m.month, m.thisYear), Type.bodyMedium, ink.ink, Modifier.weight(1f).testTag("routine-month-name"))
                val prev = stringResource(R.string.month_previous)
                val next = stringResource(R.string.month_next)
                // `icon-sm`, finger-sized.
                IconButton({ onMonth(m.prev) }, Modifier.size(ControlsTouch.controlSm).semantics { contentDescription = prev }.testTag("routine-month-prev")) {
                    Ico(LucidePaths.ChevronLeft, ink.ink, ControlsTouch.controlIcon)
                }
                IconButton({ m.next?.let(onMonth) }, Modifier.size(ControlsTouch.controlSm).semantics { contentDescription = next }.testTag("routine-month-next"), enabled = m.next != null) {
                    Ico(LucidePaths.ChevronRight, if (m.next != null) ink.ink else ink.ink.copy(alpha = 0.5f), ControlsTouch.controlIcon)
                }
            }
        }
        // (1 dp around: room for today's ring in the first or last column.)
        Column(Modifier.fillMaxWidth().padding(1.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (d in m.weekdays) {
                    Txt(weekdayLetter(d), RoutineType.micro, c.mutedForeground, Modifier.weight(1f), align = TextAlign.Center)
                }
            }
            val cells: List<MonthDay?> = List(m.pad) { null } + m.days
            for (week in cells.chunked(7)) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (i in 0 until 7) {
                        val d = week.getOrNull(i)
                        Box(Modifier.weight(1f).aspectRatio(1f)) {
                            if (d != null) MonthDayMark(d, dayWords(d, name, m.thisYear), ink, c) { tap -> onDay(d.date, tap) }
                        }
                    }
                }
            }
        }
        m.hint?.let {
            Txt(
                stringResource(if (it == MonthHint.Plain) R.string.habit_day_hint_touch else R.string.habit_day_hint_count_touch),
                Type.xs,
                c.mutedForeground,
                Modifier.padding(top = 2.dp),
                maxLines = Int.MAX_VALUE,
            )
        }
    }
}

/**
 * A day of the month: round, as the year's and the table's days ([DayMark]: its fill, pie, today's
 * ring, the light page's outline ahead), its number, the skip mark and the face.
 */
@Composable
private fun MonthDayMark(d: MonthDay, words: String, ink: RoutineInk, c: EnsydoColors, onTap: (MonthTap) -> Unit) {
    // Read out as the web's `aria-label`, a button when it's one.
    val said = Modifier.clearAndSetSemantics {
        contentDescription = words
        if (d.tap != null) role = Role.Button
    }
    BoxWithConstraints(Modifier.fillMaxSize().testTag("routine-month-day").then(said)) {
        val tap = d.tap?.let { t -> Modifier.clip(CircleShape).tap { onTap(t) } } ?: Modifier
        DayMark(RoutineDay(d.date, d.state, d.pie, d.ahead), d.today, "", ink, c, maxWidth, CircleShape, tap) {
            // Past days' numbers: the text's own; on the light page a little heavier on the grey
            // fills and the outline (kit.css).
            val (color, style) = when {
                d.onFill -> ink.on to Type.xs
                d.ahead -> c.mutedForeground to Type.xs
                !c.dark && d.state in HEAVIER -> c.foreground to RoutineType.xsMedium
                else -> c.foreground to Type.xs
            }
            Txt(d.day.toString(), style, color)
        }
        if (d.state == "skipped") {
            Ico(LucidePaths.SkipForward, c.subtleForeground, 10.dp, stroke = 2.25f, modifier = Modifier.align(Alignment.TopEnd).offset((-2).dp, 2.dp))
        }
        d.face?.let {
            Box(Modifier.align(Alignment.BottomEnd).offset(2.dp, 2.dp).size(15.dp).background(c.taskCard, CircleShape), contentAlignment = Alignment.Center) {
                Face(it, c, 13.dp)
            }
        }
    }
}

/** The month's name, the year too when it isn't this one ("December", "November 2025"). */
@Composable
private fun monthName(month: String, thisYear: Boolean): String {
    val locale = LocalConfiguration.current.locales[0]
    val ym = runCatching { YearMonth.parse(month) }.getOrNull() ?: return month
    return ym.format(DateTimeFormatter.ofPattern(if (thisYear) "LLLL" else "LLLL yyyy", locale))
        .replaceFirstChar { it.titlecase(locale) }
}

/** [sampleDetails]'s December 2026, weeks from Sunday, for previews and the screenshot test. */
internal val sampleMonth: RoutineMonthModel = RoutineMonthModel(
    month = "2026-12",
    thisYear = true,
    nav = true,
    prev = "2026-11",
    next = null,
    weekdays = listOf(0, 1, 2, 3, 4, 5, 6),
    pad = 2,
    days = (1..31).map { n ->
        val date = "2026-12-%02d".format(n)
        val known = sampleDetails.year.firstOrNull { it.date == date }
        val ahead = n > 16
        val state = when {
            n == 9 -> "skipped"
            ahead -> "none"
            else -> known?.state ?: "none"
        }
        MonthDay(
            date = date,
            day = n,
            state = state,
            pie = if (state == "partial") 90 else null,
            ahead = ahead,
            today = n == 16,
            onFill = state == "done",
            tap = if (ahead) null else MonthTap.Edit,
            days = n - 16L,
            amount = if (state == "partial") 1.0 else null,
            need = if (state == "partial") 4.0 else null,
            face = null,
        )
    },
    hint = MonthHint.Count,
)

/** The light page's past days whose numbers are medium (kit.css). */
private val HEAVIER = setOf("missed", "open", "none", "skipped", "partial")

/** The month last shown, kept outside the snapshot. */
private class Last {
    var model: RoutineMonthModel? = null
}

/** `habit_day`: "Read, Yesterday: done" (`HabitHistory.svelte` `label`, `routineStateLabel`). */
@Composable
private fun dayWords(d: MonthDay, name: String, thisYear: Boolean): String {
    val state = when (d.state) {
        "done" -> stringResource(R.string.habit_state_done)
        "partial" -> stringResource(R.string.habit_state_partial, num(d.amount ?: 0.0), num(d.need ?: 0.0))
        "skipped" -> stringResource(R.string.habit_state_skipped)
        "missed" -> stringResource(R.string.habit_state_missed)
        "open" -> stringResource(R.string.habit_state_open)
        "kept" -> stringResource(R.string.routine_card_kept)
        "slip" -> stringResource(R.string.routine_card_slip)
        "over" -> stringResource(R.string.routine_card_over)
        "overdue" -> stringResource(R.string.routine_card_overdue_state)
        else -> stringResource(R.string.habit_state_off)
    }
    return stringResource(R.string.habit_day, name, dayLabel(d.date, d.days, thisYear), state)
}
