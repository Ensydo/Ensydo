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
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.dates.Calendar
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarClock
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.Sunrise
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.rowIcon
import com.ensydo.nativeapp.ui.SheetHead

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
 * week, or a day of the calendar; no [count] for one task asked about where it's shown. [onPick] gets `today`, `tomorrow`, `nextWeek` or the date picked.
 */
// @feature:tasks.reschedule
@Composable
internal fun RescheduleSheet(visible: Boolean, count: Int?, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val held = rememberHeld(visible, count)
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        val pick = { to: String ->
            onDismiss()
            onPick(to)
        }
        SheetHead(stringResource(R.string.reschedule))
        if (held != null) {
            Txt(
                pluralStringResource(R.plurals.reschedule_desc, held, held),
                Type.body,
                LocalColors.current.mutedForeground,
                Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp).testTag("reschedule-desc"),
                maxLines = Int.MAX_VALUE,
            )
        }
        SheetForm {
            PickGroup(
                listOf(
                    PickRow("reschedule-today", stringResource(R.string.day_today), icon = rowIcon(LucidePaths.CalendarCheck)) { pick("today") },
                    PickRow("reschedule-tomorrow", stringResource(R.string.day_tomorrow), icon = rowIcon(LucidePaths.Sunrise)) { pick("tomorrow") },
                    PickRow("reschedule-week", stringResource(R.string.next_week), icon = rowIcon(LucidePaths.CalendarPlus)) { pick("nextWeek") },
                ),
                Modifier.padding(horizontal = 12.dp),
            )
            // A day of its own: the When sheet's calendar.
            Calendar(null, deadline = false, tag = "reschedule-calendar") { date -> pick(date) }
        }
    }
}
