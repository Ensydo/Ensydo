package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MenuDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PickedCheck
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetAction
import com.ensydo.nativeapp.ui.SheetMenu
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Lock
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.sheetLook

/**
 * A routine's Move to a list… (the "In a list" way of `HabitMoveDialog.svelte`, its `MoveToMenu`
 * and `HabitModeChoice`), in the app's stock sheet, drawn from the core's `routineMove` with the
 * sheet's picks: Only me when the core offers it (it's shared now), then the lists in the core's
 * order (others in it: Users), a check on the one picked; Who counts? (Together · Each of us)
 * when the core shows it; the button words the core's action (Move to Home, Move to Only me, Save,
 * or Move, off). A pick goes to [onPick] (the core works out the sheet anew); the button sends
 * [onMove] with the core's pick. Without its [title] it's the Share sheet's In a list.
 */
// @feature:habits.move
@Composable
fun ColumnScope.RoutineMove(m: RoutineMoveModel, onPick: (MovePick) -> Unit, title: Boolean = true, onMove: (MovePick) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().weight(1f, fill = false).navigationBarsPadding().padding(bottom = 8.dp).testTag("routine-move")) {
        if (title) {
            Txt(
                stringResource(R.string.habit_move),
                Type.sheetTitle,
                c.foreground,
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
            )
        }
        val look = sheetLook()
        if (look != null) {
            val me = if (!m.onlyMe) emptyList() else listOf(
                SheetAction("routine-move-me", stringResource(R.string.habit_only_me), LucidePaths.Lock, ink = c.warning, checked = m.onlyMePicked) { onPick(MovePick(null, m.pick.mode)) },
            )
            val untitled = stringResource(R.string.untitled)
            val lists = m.lists.map { l ->
                SheetAction("routine-move-list-" + l.id, l.name.ifEmpty { untitled }, if (l.others) LucidePaths.Users else LucidePaths.List, ink = c.info, checked = l.picked) {
                    onPick(MovePick(l.id, m.pick.mode))
                }
            }
            SheetMenu(look, listOf(me, lists), Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()))
        } else Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 4.dp)) {
            // (4 dp and the item's own 12: its icon on the sheet's 16 dp edge, as the title and tabs.)
            if (m.onlyMe) {
                Place(LucidePaths.Lock, stringResource(R.string.habit_only_me), m.onlyMePicked, "routine-move-me") {
                    onPick(MovePick(null, m.pick.mode))
                }
            }
            for (l in m.lists) {
                Place(
                    if (l.others) LucidePaths.Users else LucidePaths.List,
                    l.name.ifEmpty { stringResource(R.string.untitled) },
                    l.picked,
                    "routine-move-list-" + l.id,
                ) { onPick(MovePick(l.id, m.pick.mode)) }
            }
        }
        if (m.modeShown) {
            Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                WhoCounts(m.pick.mode, "routine-move-mode") { onPick(MovePick(m.pick.list, it)) }
            }
        }
        val label = when (val a = m.action) {
            MoveAction.None -> stringResource(R.string.habit_move_action)
            MoveAction.Save -> stringResource(R.string.action_save)
            MoveAction.MoveToMe -> stringResource(R.string.habit_move_to_me)
            is MoveAction.MoveTo -> stringResource(R.string.habit_move_to_list, a.name.ifEmpty { stringResource(R.string.untitled) })
        }
        PrimaryButton(label, "routine-move-save", enabled = m.action != MoveAction.None) { onMove(m.pick) }
    }
}

/** "Who counts?" and its choice (`HabitModeChoice`), the same in Move and both of Share's ways. */
@Composable
internal fun WhoCounts(mode: String, tag: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Txt(stringResource(R.string.habit_who_counts), Type.rowMedium, c.foreground)
        ModeChoice(mode, tag, onPick)
    }
}

/** A place it can go: the ⋯ menu's row (stock M3, our icon), a check where it's picked. */
@Composable
private fun Place(icon: List<String>, label: String, picked: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    DropdownMenuItem(
        text = { Txt(label, Type.row, c.foreground, maxLines = atLarge()) },
        onClick = onClick,
        modifier = Modifier.testTag(tag).semantics { selected = picked },
        leadingIcon = { Ico(icon, c.foreground, 18.dp) },
        trailingIcon = if (picked) ({ PickedCheck() }) else null,
        contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
    )
}
