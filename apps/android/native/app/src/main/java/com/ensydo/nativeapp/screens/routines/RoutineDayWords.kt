package com.ensydo.nativeapp.screens.routines

import android.content.res.Resources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.dateFormat
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * `habit_day`: "Read, 14 Dec: done" (`HabitHistory.svelte` `said`, `routineStateLabel`). The day shows
 * its number, so today and yesterday say their date too ("Read, Yesterday, 15 Dec: done"): Voice
 * Access finds a button by what's on it.
 */
@Composable
internal fun dayWords(d: MonthDay, name: String, thisYear: Boolean): String {
    val state = if (d.state == "partial") {
        stringResource(R.string.habit_state_partial, num(d.amount ?: 0.0), num(d.need ?: 0.0))
    } else {
        stringResource(stateWord(d.state))
    }
    val label = dayLabel(d.date, d.days, thisYear)
    val day = if (d.days in -1L..0L) {
        val locale = LocalConfiguration.current.locales[0]
        "$label, ${LocalDate.parse(d.date).format(dateFormat(locale, "dMMM"))}"
    } else {
        label
    }
    return stringResource(R.string.habit_day, name, day, state)
}

/** How a day went, in a word (a part-done day's amounts are [MonthDay]'s only). */
internal fun stateWord(state: String): Int = when (state) {
    "done" -> R.string.habit_state_done
    "partial" -> R.string.habit_state_part
    "skipped" -> R.string.habit_state_skipped
    "missed" -> R.string.habit_state_missed
    "open" -> R.string.habit_state_open
    "kept" -> R.string.routine_card_kept
    "slip" -> R.string.routine_card_slip
    "over" -> R.string.routine_card_over
    "overdue" -> R.string.routine_card_overdue_state
    else -> R.string.habit_state_off
}

/** What TalkBack says for a card's or the table's day ([today]: today's date): the mark is only a colour. */
internal fun dayWords(r: Resources, d: RoutineDay, name: String, today: String): String {
    val date = runCatching { LocalDate.parse(d.date) }.getOrNull()
    val now = runCatching { LocalDate.parse(today) }.getOrNull()
    if (date == null || now == null) return name
    val label = dayLabel(r, date, ChronoUnit.DAYS.between(now, date), date.year == now.year)
    return r.getString(R.string.habit_day, name, label, r.getString(stateWord(d.state)))
}

/** [dayWords] on a day's mark, worked out once: a page draws hundreds of days. */
@Composable
internal fun Modifier.saysDay(d: RoutineDay, name: String, today: String): Modifier {
    val r = LocalContext.current.resources
    val words = remember(r, d, name, today) { dayWords(r, d, name.ifEmpty { r.getString(R.string.untitled) }, today) }
    return semantics { contentDescription = words }
}
