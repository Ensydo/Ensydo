package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MenuDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SheetAction
import com.ensydo.nativeapp.ui.SheetMenu
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.ArchiveRestore
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.sheetLook

/**
 * A routine's ⋯ menu on a phone (`HabitDetail.svelte` `menuItems` in a `MenuSheet`, here the app's
 * stock sheet): its name, Edit routine ([onEdit]), Move to a list… ([onMove], its sheet; neither when the user only [watching] it), then Archive (Take out of the archive when it's
 * archived), a line, and Delete routine. Picking one closes the sheet ([onPick]).
 */
// @feature:habits.archive-delete @feature:habits.move
@Composable
fun RoutineMenu(name: String, archived: Boolean, watching: Boolean, onEdit: () -> Unit, onMove: () -> Unit, onPick: (RoutineSet) -> Unit) {
    val c = LocalColors.current
    val look = sheetLook()
    if (look != null) {
        // A page of the details' sheet, under its own head ([RoutineLayer]).
        val away = SheetAction(
            "routine-menu-archive",
            stringResource(if (archived) R.string.habit_unarchive else R.string.habit_archive),
            if (archived) LucidePaths.ArchiveRestore else LucidePaths.Archive,
            ink = c.warning,
            quick = true,
        ) { onPick(RoutineSet.Archived(!archived)) }
        val change = if (watching) emptyList() else listOf(
            SheetAction("routine-menu-edit", stringResource(R.string.habit_edit), LucidePaths.Pencil, ink = c.info, quick = true, onClick = onEdit),
            SheetAction("routine-menu-move", stringResource(R.string.habit_move), LucidePaths.FolderInput, ink = c.primaryText, opens = true, quick = true, onClick = onMove),
        )
        val delete = SheetAction("routine-menu-delete", stringResource(R.string.habit_delete), LucidePaths.Trash2, destructive = true) { onPick(RoutineSet.Deleted(true)) }
        SheetMenu(look, listOf(change + away, listOf(delete)), Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp).testTag("routine-menu"))
        return
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("routine-menu")) {
        Txt(
            name.ifEmpty { stringResource(R.string.untitled) },
            Type.sheetTitle,
            c.foreground,
            // Over the icons, as the web's sheet title.
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        )
        // A routine the user only watches can't be edited or moved (`HabitDetail.svelte`).
        if (!watching) {
            Item(LucidePaths.Pencil, stringResource(R.string.habit_edit), c.foreground, "routine-menu-edit", onEdit)
            Item(LucidePaths.FolderInput, stringResource(R.string.habit_move), c.foreground, "routine-menu-move", onMove)
        }
        Item(
            if (archived) LucidePaths.ArchiveRestore else LucidePaths.Archive,
            stringResource(if (archived) R.string.habit_unarchive else R.string.habit_archive),
            c.foreground,
            "routine-menu-archive",
        ) { onPick(RoutineSet.Archived(!archived)) }
        HorizontalDivider(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), color = c.border)
        Item(LucidePaths.Trash2, stringResource(R.string.habit_delete), c.destructive, "routine-menu-delete") {
            onPick(RoutineSet.Deleted(true))
        }
    }
}

/** A row of the menu: stock M3, our icon. */
@Composable
private fun Item(icon: List<String>, label: String, ink: Color, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Txt(label, Type.row, ink) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
        leadingIcon = { Ico(icon, ink, 18.dp) },
        contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
    )
}
