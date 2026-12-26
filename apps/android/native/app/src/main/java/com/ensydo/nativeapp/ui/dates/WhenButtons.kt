package com.ensydo.nativeapp.ui.dates

import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Hourglass
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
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

/**
 * The card band's date buttons (TaskDetailFooter's quick actions): the calendar until the task
 * has a date, the hourglass until it has a deadline. Once set, the chips row's When chip opens
 * the picker instead. A tap opens it on [onOpen]'s page.
 */
// @feature:tasks.due-date
@Composable
fun WhenButtons(model: WhenModel, onOpen: (WhenPage) -> Unit, modifier: Modifier = Modifier, due: Boolean = true, deadline: Boolean = true) {
    // @feature:tasks.detail-actions
    // Each only where chosen for the band (Settings › Appearance) and not set yet.
    if (!(due && model.start == null && !model.someday) && !(deadline && model.deadline == null)) return
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        if (due && model.start == null && !model.someday) {
            IconButton(LucidePaths.CalendarDays, stringResource(R.string.`when`), "when-open", Modifier.guideAnchor(Guide.WHEN)) { onOpen(WhenPage.Main) }
        }
        // @feature:tasks.deadline
        if (deadline && model.deadline == null) {
            IconButton(LucidePaths.Hourglass, stringResource(R.string.deadline), "deadline-open") { onOpen(WhenPage.Deadline) }
        }
    }
}

/** [WhenButtons] of a new task before the core has said anything of its dates: the same to look at, nothing to tap yet. */
@Composable
fun WhenButtonsComing(due: Boolean, deadline: Boolean) {
    val c = LocalColors.current
    for (icon in listOfNotNull(LucidePaths.CalendarDays.takeIf { due }, LucidePaths.Hourglass.takeIf { deadline })) {
        Box(Modifier.size(width = 40.dp, height = 44.dp), contentAlignment = Alignment.Center) { Ico(icon, c.mutedForeground, 22.dp) }
    }
}

@Composable
private fun IconButton(icon: List<String>, label: String, tag: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = modifier.size(width = 40.dp, height = 44.dp).testTag(tag).semantics { contentDescription = label },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
    ) { Ico(icon, c.mutedForeground, 22.dp) }
}
