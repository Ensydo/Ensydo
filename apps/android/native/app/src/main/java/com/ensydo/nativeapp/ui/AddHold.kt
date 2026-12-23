package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.MessageCircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Square
import com.ensydo.nativeapp.ui.lucide.StickyNote

/**
 * + held's Ask, until Settings › Assist comes (AddHoldMenu.svelte's `hold-ask-soon`): a sheet
 * that says what it will do.
 */
// @feature:tasks.add-hold-menu
@Composable
fun AskSoonSheet(visible: Boolean, onDismiss: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) { AskSoonBody() }
}

@Composable
internal fun AskSoonBody() {
    val c = LocalColors.current
    Txt(stringResource(R.string.add_kind_ask), Type.section, c.foreground, Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp))
    Txt(
        stringResource(R.string.add_hold_ask_soon),
        Type.row,
        c.mutedForeground,
        Modifier.padding(start = 20.dp, end = 20.dp, bottom = 24.dp).testTag("hold-ask-soon"),
        maxLines = Int.MAX_VALUE,
    )
}

/**
 * + held's rows, top to bottom (AddHoldMenu.svelte): Section where the list on screen can get one,
 * Ask, Routine, Note, Task (nearest the thumb). Their keys, labels and icons.
 */
internal fun holdRows(section: Boolean): List<Triple<String, Int, List<String>>> = listOfNotNull(
    if (section) Triple("add:section", R.string.add_kind_section, LucidePaths.Rows3) else null,
    Triple("add:ask", R.string.add_kind_ask, LucidePaths.MessageCircleQuestionMark),
    Triple("add:routine", R.string.add_kind_habit, LucidePaths.Repeat),
    Triple("add:note", R.string.add_kind_note, LucidePaths.StickyNote),
    Triple("add:task", R.string.add_kind_task, LucidePaths.Square),
)
