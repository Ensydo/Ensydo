package com.ensydo.nativeapp.ui.dates

import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.X
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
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
 * [WhenEdit.Reminder]; the core keeps to at most ten. ("Other…", any other reminder on a wheel,
 * comes later.)
 */
// @feature:reminders.set
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReminderPage(m: WhenModel, deadline: Boolean, onEdit: (WhenEdit) -> Unit, back: () -> Unit) {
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
                            label = { Txt(chipLabel(chip.word, words), Type.bodyMedium, if (!on) c.foreground else if (red) c.onPrimary else c.stateForeground) },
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
    }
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
