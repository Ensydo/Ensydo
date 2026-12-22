package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.RoutineGiven
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.devOn
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.tokens.FontWeights

/** Opens the routine editor filled in; null where there's none to open. */
val LocalMakeRoutine = staticCompositionLocalOf<((RoutineGiven) -> Unit)?> { null }

/**
 * "Make it a routine" on a task's Repeat page (behind DevSwitches.BarTrial): closes the picker and
 * opens the routine editor with the task's title and repeat. The task stays as it is. Nothing is
 * shown without a title (several tasks, a task not named yet, a note), nor without a repeat a
 * routine can have ([RepeatFacts.routine]).
 */
// @feature:habits.create
@Composable
internal fun MakeRoutine(model: WhenModel, onDismiss: () -> Unit) {
    val open = LocalMakeRoutine.current
    val title = model.title
    val repeat = model.repeat?.takeIf { it.routine }
    if (!devOn(DevSwitches.BarTrial) || open == null || title == null || repeat == null) return
    val c = LocalColors.current
    PressBox(
        onClick = {
            onDismiss()
            open(RoutineGiven(title, repeat = repeat))
        },
        // Out by its padding, so the icon stands on the sheet's edge.
        modifier = Modifier.offset(x = (-10).dp).heightIn(min = 48.dp).testTag("make-routine"),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
    ) {
        Row(
            Modifier.padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Ico(LucidePaths.Repeat, c.foreground, 20.dp)
            Txt(stringResource(R.string.make_routine), Type.rowTitle.copy(fontWeight = FontWeights.fontMedium), c.foreground, maxLines = 2)
        }
    }
}
