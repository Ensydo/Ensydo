package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.MessageCircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.Plus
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
private fun AskSoonBody() {
    SheetHead(stringResource(R.string.add_kind_ask))
    Txt(
        stringResource(R.string.add_hold_ask_soon),
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(start = 20.dp, end = 20.dp, bottom = 24.dp).testTag("hold-ask-soon"),
        maxLines = Int.MAX_VALUE,
    )
}

/**
 * What a page that isn't of tasks adds (Routines: a routine, a category): its header's + offers it,
 * and + held, in place of [holdRows] ([Chrome.addHere]).
 */
@Immutable
internal class AddPick(val key: String, val label: String, val icon: List<String>, val onPick: () -> Unit)

/** The header's + with [picks] in a menu at it; only one of them is done at once. */
@Composable
internal fun addButton(picks: List<AddPick>): HeadButton {
    var open by remember { mutableStateOf(false) }
    val menu: @Composable () -> Unit = {
        EnsydoMenu(open, { open = false }) {
            picks.forEach { p ->
                EnsydoMenuItem(p.label, "page-" + p.key.replace(':', '-'), icon = p.icon) {
                    open = false
                    p.onPick()
                }
            }
        }
    }
    return headButton(LucidePaths.Plus, picks.singleOrNull()?.label ?: stringResource(R.string.header_add), "page-add", menu) {
        picks.singleOrNull()?.onPick?.invoke() ?: run { open = true }
    }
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
