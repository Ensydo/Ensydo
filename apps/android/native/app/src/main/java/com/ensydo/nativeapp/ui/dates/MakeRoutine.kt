package com.ensydo.nativeapp.ui.dates

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.RoutineGiven
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.devOn
import com.ensydo.nativeapp.ui.lucide.Repeat

/** Opens the routine editor filled in; null where there's none to open. */
val LocalMakeRoutine = staticCompositionLocalOf<((RoutineGiven) -> Unit)?> { null }

/**
 * "Make it a routine" on a task's Repeat page (behind DevSwitches.BarTrial): closes the sheet
 * ([onClose]) and opens the routine editor with the task's title and repeat. The task stays as it
 * is. Null without a title (several tasks, a task not named yet, a note), and without a repeat a
 * routine can have ([RepeatFacts.routine]).
 */
// @feature:habits.create
@Composable
internal fun makeRoutineRow(model: WhenModel, onClose: () -> Unit): PickRow? {
    val open = LocalMakeRoutine.current
    val title = model.title
    val repeat = model.repeat?.takeIf { it.routine }
    if (!devOn(DevSwitches.BarTrial) || open == null || title == null || repeat == null) return null
    val c = LocalColors.current
    return PickRow("make-routine", stringResource(R.string.make_routine), icon = { Ico(LucidePaths.Repeat, c.mutedForeground, 20.dp) }) {
        onClose()
        open(RoutineGiven(title, repeat = repeat))
    }
}
