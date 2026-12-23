package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetRow
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.dates.Calendar
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarClock
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.Sunrise

/** Overdue's heading's button (`RescheduleButton.svelte`'s trigger): opens [RescheduleSheet]. */
// @feature:tasks.reschedule
@Composable
internal fun RescheduleButton(onClick: () -> Unit) {
    TextButton(onClick, Modifier.testTag("reschedule")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Ico(LucidePaths.CalendarClock, LocalColors.current.primaryText, 16.dp)
            Txt(stringResource(R.string.reschedule), Type.rowMeta, LocalColors.current.primaryText)
        }
    }
}

/**
 * Where Reschedule moves Today's [count] overdue tasks (the web's popover): Today, Tomorrow, Next
 * week, or a day of the calendar. [onPick] gets `today`, `tomorrow`, `nextWeek` or the date picked.
 */
// @feature:tasks.reschedule
@Composable
internal fun RescheduleSheet(visible: Boolean, count: Int, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val c = LocalColors.current
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        SheetForm {
            val pick = { to: String ->
                onDismiss()
                onPick(to)
            }
            SheetTitle(stringResource(R.string.reschedule))
            Txt(
                pluralStringResource(R.plurals.reschedule_desc, count, count),
                Type.xs,
                c.mutedForeground,
                Modifier.padding(horizontal = 20.dp).padding(bottom = 4.dp).testTag("reschedule-desc"),
            )
            SheetRow(stringResource(R.string.day_today), "reschedule-today", onClick = { pick("today") }) { Ico(LucidePaths.CalendarCheck, c.mutedForeground, 18.dp) }
            SheetRow(stringResource(R.string.day_tomorrow), "reschedule-tomorrow", onClick = { pick("tomorrow") }) { Ico(LucidePaths.Sunrise, c.mutedForeground, 18.dp) }
            SheetRow(stringResource(R.string.next_week), "reschedule-week", onClick = { pick("nextWeek") }) { Ico(LucidePaths.CalendarPlus, c.mutedForeground, 18.dp) }
            // A day of its own: the When sheet's calendar.
            Calendar(null, deadline = false, tag = "reschedule-calendar") { date -> pick(date) }
        }
    }
}
