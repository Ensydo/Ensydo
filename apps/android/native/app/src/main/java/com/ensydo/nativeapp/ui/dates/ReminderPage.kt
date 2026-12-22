package com.ensydo.nativeapp.ui.dates

import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.X
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import com.ensydo.nativeapp.DateFact
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.NotificationsOffNote
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Ok
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords

/**
 * The When picker's Reminders page (`ReminderPanel.svelte`, the phone's `large`), for the start's
 * reminders or the deadline's ([deadline], in red): which date they're before, what's set (each as
 * the moment it fires and how long before, with an ×), then the common ones under a label that
 * says the rest; a set chip is pressed and a tap takes it away again. Each tap is one
 * [WhenEdit.Reminder]; the core keeps to at most ten. "Other…" opens a wheel for any other one,
 * which the core works out ([other]).
 */
// @feature:reminders.set
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReminderPage(m: WhenModel, deadline: Boolean, onEdit: (WhenEdit) -> Unit, other: OtherSource?, back: () -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val locale = locale()
    val r = if (deadline) m.deadlineReminders else m.reminders
    val due = r.due
    val red = deadline
    PageHead(stringResource(R.string.reminders), deadline = deadline, onBack = back)
    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (due != null) {
            val day = longDate(due, locale)
            val whenText = if (due.time != null) "$day, ${words.time(due.time)}" else stringResource(R.string.reminders_all_day, day)
            Txt(
                stringResource(if (red) R.string.reminders_for_deadline else R.string.reminders_for, whenText),
                Type.body,
                c.mutedForeground,
                Modifier.padding(horizontal = 2.dp).testTag(if (red) "reminders-deadline" else "reminders-start"),
            )
        }
        // What's set: rows apart by a gap of the sheet's colour, no lines.
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(EnsydoTokens.radius.surface)).testTag("reminders-set"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            if (r.set.isEmpty()) {
                Txt(stringResource(R.string.reminders_none_yet), Type.body, c.mutedForeground, Modifier.fillMaxWidth().background(c.fillQuiet).padding(12.dp))
            }
            r.set.forEach { s ->
                val remove = stringResource(R.string.reminder_remove)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).background(c.fillQuiet).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp).testTag("reminder-set"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Ico(LucidePaths.Bell, if (red) c.destructive else c.mutedForeground, 16.dp)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        val fires = s.fires?.let { f -> longDate(f, locale) + (f.time?.let { ", " + words.time(it) } ?: "") } ?: ""
                        Txt(fires, Type.row, if (red) c.destructive else c.foreground, Modifier.testTag("reminder-when"), maxLines = 1)
                        Txt(reminderLabel(s.word, words), Type.meta, c.mutedForeground, maxLines = 1)
                    }
                    PressBox(
                        onClick = { onEdit(WhenEdit.Reminder(deadline, s.minutes, on = false)) },
                        modifier = Modifier.size(36.dp).testTag("reminder-remove").semantics { contentDescription = remove },
                        shape = CircleShape,
                    ) { Ico(LucidePaths.X, c.mutedForeground, 16.dp) }
                }
            }
        }
        // Set, but they can't show here: "Notifications are off on this device. Turn on".
        if (r.set.isNotEmpty()) NotificationsOffNote(Modifier.padding(horizontal = 2.dp))
        if (r.chips.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                // The chips say only what differs; the label above them says the rest.
                val label = when {
                    r.tonight -> stringResource(R.string.action_add)
                    due?.time != null -> stringResource(R.string.reminders_add_before)
                    else -> stringResource(R.string.reminders_add_days, words.time("09:00"))
                }
                Txt(label, Type.meta, c.mutedForeground, Modifier.padding(start = 2.dp, top = 4.dp))
                FlowRow(Modifier.testTag("reminder-chips"), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    r.chips.forEach { chip ->
                        val on = chip.on
                        FilterChip(
                            selected = on,
                            enabled = on || !r.full,
                            onClick = { onEdit(WhenEdit.Reminder(deadline, chip.minutes, on = !on)) },
                            label = { Txt(chipLabel(chip.word, words), Type.bodyMedium, if (!on) c.foreground else if (red) c.onDestructive else c.stateForeground) },
                            modifier = Modifier.testTag("reminder-chip-${chip.minutes}"),
                            shape = RoundedCornerShape(EnsydoTokens.radius.island),
                            border = null,
                            colors = FilterChipDefaults.filterChipColors(
                                containerColor = c.fillQuiet,
                                selectedContainerColor = if (red) c.destructive else c.state,
                            ),
                        )
                    }
                }
            }
        }
        if (other != null && due != null) OtherPart(due, r, deadline, other, onEdit)
    }
}

/** Works out the "Other…" wheel (the core's `reminder_other`) for a date, a wheel and what's set. */
typealias OtherSource = suspend (DateFact, OtherWheel, List<Long>) -> OtherReminder?

/**
 * "Other…" (`ReminderPanel.svelte`'s wheel): a row of its own that opens a wheel. All day: which
 * day before, and the time on it; at a time: how many of which unit before. Under it, when that
 * fires and Add. The core says the columns, the offset, when it fires and whether it may be added.
 */
// @feature:reminders.set
@Composable
private fun OtherPart(due: DateFact, r: Reminders, deadline: Boolean, other: OtherSource, onEdit: (WhenEdit) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val locale = locale()
    val name = if (deadline) "deadline" else "start"
    var open by rememberSaveable(deadline) { mutableStateOf(false) }
    // Kept while it's closed, and worked out before it opens, so it opens on the wheel it was left at.
    var wheel by rememberSaveable(deadline, saver = OtherWheelSaver) { mutableStateOf(OtherWheel()) }
    var o by remember(deadline) { mutableStateOf<OtherReminder?>(null) }
    var answeredFor by remember(deadline) { mutableStateOf<OtherWheel?>(null) }
    val set = remember(r.set) { r.set.map { it.minutes } }
    LaunchedEffect(due, wheel, set) {
        val asked = wheel
        val answer = other(due, asked, set)
        o = answer
        answeredFor = asked
        // The core keeps the amount to what the unit allows (`wheel.amount = min(...)` on the web).
        if (answer != null && answer.amount != asked.amount) wheel = asked.copy(amount = answer.amount)
    }
    PressBox(
        onClick = { open = !open },
        modifier = Modifier.heightIn(min = 40.dp).testTag("reminder-custom-$name").semantics { role = Role.Button },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = if (open) c.fillQuiet else Color.Transparent,
    ) {
        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(LucidePaths.Plus, c.primaryText, 16.dp)
            Spacer(Modifier.width(6.dp))
            Txt(stringResource(R.string.reminder_other), Type.bodyMedium, c.primaryText)
        }
    }
    if (!open) return
    val now = o ?: return
    // Add waits for the wheels to rest and the core to answer for where they stand.
    var moving by remember { mutableStateOf(setOf<String>()) }
    fun turning(tag: String): (Boolean) -> Unit = { on -> moving = if (on) moving + tag else moving - tag }
    val pending = answeredFor != wheel
    val context = LocalContext.current
    val hours24 = remember(context) { android.text.format.DateFormat.is24HourFormat(context) }
    Column(Modifier.testTag("reminder-other"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.fillMaxWidth().height(ROW * (2 * AROUND + 1)), contentAlignment = Alignment.Center) {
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
        Row(verticalAlignment = Alignment.CenterVertically) {
            val fires = now.fires?.let { f -> longDate(f, locale) + (f.time?.let { ", " + words.time(it) } ?: "") } ?: ""
            Txt(fires, Type.rowSemibold, if (deadline) c.destructive else c.foreground, Modifier.weight(1f).padding(start = 2.dp).testTag("reminder-other-when"), maxLines = 1)
            AddButton(enabled = now.canAdd && !pending && moving.isEmpty(), deadline = deadline) {
                onEdit(WhenEdit.Reminder(deadline, now.minutes, on = true))
                open = false
            }
        }
    }
}

/** Add, in the picked colour: the state's, or the deadline's red. Faded while it can't be pressed. */
@Composable
private fun AddButton(enabled: Boolean, deadline: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    val fill = if (deadline) c.destructive else c.state
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .width(140.dp)
            .height(48.dp)
            .testTag("reminder-other-add")
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        pressed = Ok.mix(Color.Black, fill, 0.12f),
    ) {
        Txt(stringResource(R.string.action_add), Type.rowSemibold, if (deadline) c.onDestructive else c.stateForeground)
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

/** A chip, said short under the label ("On time", "15 min", "2 h", "1 day", "1 week", "18:00"; `reminderChipLabel`). */
@Composable
private fun chipLabel(w: ReminderWord, words: RowWords): String = when (w.kind) {
    "onTime" -> stringResource(R.string.reminder_chip_on_time)
    "sameDay" -> stringResource(R.string.reminder_chip_same_day)
    "at" -> words.time(w.time ?: "00:00")
    else -> when (w.unit) {
        "minute" -> stringResource(R.string.duration_min, w.amount)
        "hour" -> stringResource(R.string.duration_h, w.amount)
        "week" -> pluralStringResource(R.plurals.unit_week, w.amount, w.amount)
        else -> pluralStringResource(R.plurals.duration_days, w.amount, w.amount)
    }
}

@Composable
private fun amount(w: ReminderWord): String = when (w.unit) {
    "week" -> pluralStringResource(R.plurals.unit_week, w.amount, w.amount)
    "day" -> pluralStringResource(R.plurals.unit_day, w.amount, w.amount)
    "hour" -> pluralStringResource(R.plurals.unit_hour, w.amount, w.amount)
    else -> pluralStringResource(R.plurals.unit_minute, w.amount, w.amount)
}
