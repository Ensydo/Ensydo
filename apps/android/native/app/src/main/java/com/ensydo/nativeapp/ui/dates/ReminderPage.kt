package com.ensydo.nativeapp.ui.dates

import com.ensydo.nativeapp.ui.lucide.Plus
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.DateFact
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickPage
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.SheetNav
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.is24Hour

/** Works out the "Add custom…" wheel (the core's `reminder_other`) for a date, a wheel and what's set. */
typealias OtherSource = suspend (DateFact, OtherWheel, List<Long>) -> OtherReminder?

/**
 * Any other reminder (`ReminderPanel.svelte`'s wheel). All day: which day before, and the time on
 * it; at a time: how many of which unit before. The row under it says when that fires and adds it,
 * which is done. The core says the columns, the offset, when it fires and whether it may be added.
 */
// @feature:reminders.set
@Composable
internal fun ColumnScope.OtherReminderPage(r: Reminders, nav: SheetNav, deadline: Boolean, other: OtherSource, onEdit: (WhenEdit) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val locale = locale()
    val due = r.due
    var wheel by rememberSaveable(deadline, saver = OtherWheelSaver) { mutableStateOf(OtherWheel()) }
    var o by remember(deadline) { mutableStateOf<OtherReminder?>(null) }
    var answeredFor by remember(deadline) { mutableStateOf<OtherWheel?>(null) }
    val set = remember(r.set) { r.set.map { it.minutes } }
    // (Asked for the wheel as drawn, which starts it: read inside, it could already stand elsewhere.)
    val asked = wheel
    LaunchedEffect(due, asked, set) {
        val answer = due?.let { other(it, asked, set) }
        o = answer
        answeredFor = asked
        // The core keeps the amount to what the unit allows (`wheel.amount = min(...)` on the web).
        // Turned on meanwhile: that stays, and is asked for next.
        if (answer != null && answer.amount != asked.amount && wheel == asked) wheel = asked.copy(amount = answer.amount)
    }
    // The row waits for the wheels to rest and the core to answer for where they stand.
    var moving by remember { mutableStateOf(setOf<String>()) }
    fun turning(tag: String): (Boolean) -> Unit = { on -> moving = if (on) moving + tag else moving - tag }
    val hours24 = is24Hour()
    PickPage(stringResource(R.string.reminder), "other-reminder-page", nav) {
        val now = o
        Box(Modifier.fillMaxWidth().height(ROW * (2 * AROUND + 1)).testTag("reminder-other"), contentAlignment = Alignment.Center) {
            // (Still being worked out, a moment: its place stays.)
            if (now == null) return@Box
            WheelBand()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                if (now.timed) {
                    val amounts = remember(now.most) { (1..now.most).map(Int::toString) }
                    val unitLabels = now.units.map { u -> unitLabel(u) }
                    Wheel(
                        amounts, now.amount - 1, loop = false, tag = "other-amount",
                        label = stringResource(R.string.how_long_before), onMoving = turning("other-amount"),
                    ) { i -> wheel = wheel.copy(amount = i + 1) }
                    Wheel(
                        unitLabels, now.units.indexOf(wheel.unit).coerceAtLeast(0), loop = false, tag = "other-unit", width = 96.dp,
                        label = stringResource(R.string.unit), onMoving = turning("other-unit"),
                    ) { i -> wheel = wheel.copy(unit = now.units[i]) }
                    Txt(stringResource(R.string.before_word), Type.body, c.mutedForeground, Modifier.padding(start = 8.dp))
                } else {
                    val dayLabels = now.days.map { d -> dayLabel(d) }
                    Wheel(
                        dayLabels, now.days.indexOf(wheel.day).coerceAtLeast(0), loop = false, tag = "other-day", width = 140.dp,
                        label = stringResource(R.string.reminder_day), onMoving = turning("other-day"),
                    ) { i -> wheel = wheel.copy(day = now.days[i]) }
                    Box(Modifier.weight(1f)) {
                        TimeWheel(
                            "%02d:%02d".format(java.util.Locale.ROOT, wheel.hour, wheel.minute), hours24,
                            onChange = { t -> wheel = wheel.copy(hour = t.take(2).toInt(), minute = t.drop(3).take(2).toInt()) },
                            band = false,
                            onMoving = turning("other-time"),
                        )
                    }
                }
            }
        }
        val fires = now?.fires?.let { f -> longDate(f, locale) + (f.time?.let { ", " + words.time(it) } ?: "") }
        PickGroup(
            listOf(
                PickRow(
                    "reminder-other-add",
                    stringResource(R.string.action_add),
                    note = fires,
                    enabled = now != null && now.canAdd && answeredFor == wheel && moving.isEmpty(),
                    icon = { Ico(LucidePaths.Plus, c.mutedForeground, 20.dp) },
                ) {
                    if (now != null) onEdit(WhenEdit.Reminder(deadline, now.minutes, on = true))
                    nav.done()
                },
            ),
        )
    }
}

private val OtherWheelSaver = androidx.compose.runtime.saveable.listSaver<androidx.compose.runtime.MutableState<OtherWheel>, Int>(
    save = { s -> s.value.let { listOf(it.day, it.hour, it.minute, it.amount, it.unit) } },
    restore = { l -> mutableStateOf(OtherWheel(l[0], l[1], l[2], l[3], l[4])) },
)

/** A unit (minutes in it) as the wheel says it. */
@Composable
private fun unitLabel(u: Int): String = when (u) {
    1 -> stringResource(R.string.unit_minutes_short)
    60 -> stringResource(R.string.unit_hours_short)
    1440 -> stringResource(R.string.unit_days)
    else -> stringResource(R.string.unit_weeks)
}

/** A day before the date as the wheel says it ("On the day", "2 days before", "1 week before"). */
@Composable
private fun dayLabel(d: Int): String = if (d == 0) {
    stringResource(R.string.reminder_on_the_day)
} else {
    stringResource(
        R.string.reminder_before,
        if (d % 7 == 0) pluralStringResource(R.plurals.unit_week, d / 7, d / 7) else pluralStringResource(R.plurals.unit_day, d, d),
    )
}

/** The reminders as the tile says them: when each fires ("Today 9:00, Fri 8:00"), or null. */
internal fun reminderMoments(r: Reminders, words: RowWords): String? =
    r.set.mapNotNull { s -> s.fires?.let { f -> words.day(f) + (f.time?.let { " " + words.time(it) } ?: "") } }
        .joinToString(", ")
        .ifEmpty { null }

/** How long before ("15 minutes before", "1 day before, 9:00"; `reminderLabel`). */
@Composable
internal fun reminderLabel(w: ReminderWord, words: RowWords): String {
    val amount = amount(w)
    val time = w.time?.let(words::time) ?: ""
    return when (w.kind) {
        "onTime" -> stringResource(R.string.reminder_at_due)
        "before" -> stringResource(R.string.reminder_before, amount)
        "after" -> stringResource(R.string.reminder_after, amount)
        "sameDay", "at" -> stringResource(R.string.reminder_on_day, time)
        "daysBefore" -> stringResource(R.string.reminder_before_at, amount, time)
        else -> stringResource(R.string.reminder_after_at, amount, time)
    }
}

@Composable
private fun amount(w: ReminderWord): String = when (w.unit) {
    "week" -> pluralStringResource(R.plurals.unit_week, w.amount, w.amount)
    "day" -> pluralStringResource(R.plurals.unit_day, w.amount, w.amount)
    "hour" -> pluralStringResource(R.plurals.unit_hour, w.amount, w.amount)
    else -> pluralStringResource(R.plurals.unit_minute, w.amount, w.amount)
}
