package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SheetAction
import com.ensydo.nativeapp.ui.SheetMenu
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.ArchiveRestore
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.TextAlignStart
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.EyeOff
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.LogOut
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.UserRoundGroup
import com.ensydo.nativeapp.ui.sheetLook

/**
 * A routine's ⋯ menu on a phone (`HabitDetail.svelte` `menuItems` in a `MenuSheet`, here the app's
 * stock sheet): its name, Edit routine ([onEdit]), Add description while it has none
 * ([onDescribe]: it's typed in place in the details), All routines when it's open outside the
 * Routines page ([onAll]), Move to a list… ([onMove], its sheet), then
 * Archive (Take out of the archive when it's archived), a line, Leave routine ([onLeave], when
 * [canLeave]) and Delete routine. One the user only [watching]: Category ([onFile], its picker:
 * where the web drags it onto a heading) and Stop watching ([onLeave]) alone. Picking one closes
 * the sheet ([onPick]).
 */
// @feature:habits.archive-delete @feature:habits.move @feature:habits.watch @feature:habits.description
@Composable
fun RoutineMenu(
    name: String,
    archived: Boolean,
    watching: Boolean,
    onEdit: () -> Unit,
    onMove: () -> Unit,
    canLeave: Boolean = false,
    onLeave: () -> Unit = {},
    onFile: () -> Unit = {},
    onDescribe: (() -> Unit)? = null,
    onAll: (() -> Unit)? = null,
    onPick: (RoutineSet) -> Unit,
) {
    val c = LocalColors.current
    val look = sheetLook()
    if (look != null) {
        // A page of the details' sheet, under its own head ([RoutineLayer]).
        if (watching) {
            val file = SheetAction("routine-menu-category", stringResource(R.string.habit_category), LucidePaths.Rows3, opens = true, onClick = onFile)
            val unwatch = SheetAction("routine-menu-unwatch", stringResource(R.string.routine_unwatch), LucidePaths.EyeOff, destructive = true, onClick = onLeave)
            SheetMenu(look, listOf(listOf(file), listOf(unwatch)), Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp).testTag("routine-menu"))
            return
        }
        val away = SheetAction(
            "routine-menu-archive",
            stringResource(if (archived) R.string.habit_unarchive else R.string.habit_archive),
            if (archived) LucidePaths.ArchiveRestore else LucidePaths.Archive,
            ink = c.warning,
            quick = true,
        ) { onPick(RoutineSet.Archived(!archived)) }
        val change = listOfNotNull(
            SheetAction("routine-menu-edit", stringResource(R.string.habit_edit), LucidePaths.Pencil, ink = c.info, quick = true, onClick = onEdit),
            onDescribe?.let { SheetAction("routine-menu-describe", stringResource(R.string.habit_description_add), LucidePaths.TextAlignStart, onClick = it) },
            onAll?.let { SheetAction("routine-menu-all", stringResource(R.string.habit_all), LucidePaths.Repeat, onClick = it) },
            SheetAction("routine-menu-move", stringResource(R.string.habit_move), LucidePaths.FolderInput, ink = c.primaryText, opens = true, quick = true, onClick = onMove),
        )
        val leave = if (canLeave) listOf(SheetAction("routine-menu-leave", stringResource(R.string.routine_leave), LucidePaths.LogOut, destructive = true, onClick = onLeave)) else emptyList()
        val delete = SheetAction("routine-menu-delete", stringResource(R.string.habit_delete), LucidePaths.Trash2, destructive = true) { onPick(RoutineSet.Deleted(true)) }
        SheetMenu(look, listOf(change + away, leave + delete), Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp).testTag("routine-menu"))
        return
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("routine-menu")) {
        Txt(
            name.ifEmpty { stringResource(R.string.untitled) },
            Type.sheetTitle,
            c.foreground,
            // Over the icons, as the web's sheet title.
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
            maxLines = atLarge(),
        )
        // A routine the user only watches can't be edited, moved, archived or deleted (`HabitDetail.svelte`).
        if (watching) {
            Item(LucidePaths.Rows3, stringResource(R.string.habit_category), c.foreground, "routine-menu-category", onFile)
            Item(LucidePaths.EyeOff, stringResource(R.string.routine_unwatch), c.destructive, "routine-menu-unwatch", onLeave)
            return@Column
        }
        Item(LucidePaths.Pencil, stringResource(R.string.habit_edit), c.foreground, "routine-menu-edit", onEdit)
        onDescribe?.let { Item(LucidePaths.TextAlignStart, stringResource(R.string.habit_description_add), c.foreground, "routine-menu-describe", it) }
        onAll?.let { Item(LucidePaths.Repeat, stringResource(R.string.habit_all), c.foreground, "routine-menu-all", it) }
        Item(LucidePaths.FolderInput, stringResource(R.string.habit_move), c.foreground, "routine-menu-move", onMove)
        Item(
            if (archived) LucidePaths.ArchiveRestore else LucidePaths.Archive,
            stringResource(if (archived) R.string.habit_unarchive else R.string.habit_archive),
            c.foreground,
            "routine-menu-archive",
        ) { onPick(RoutineSet.Archived(!archived)) }
        HorizontalDivider(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), color = c.border)
        if (canLeave) Item(LucidePaths.LogOut, stringResource(R.string.routine_leave), c.destructive, "routine-menu-leave", onLeave)
        Item(LucidePaths.Trash2, stringResource(R.string.habit_delete), c.destructive, "routine-menu-delete") {
            onPick(RoutineSet.Deleted(true))
        }
    }
}

/**
 * Where a routine is filed (the ⋯'s Category of one the user only watches, or Move to category…):
 * without one, under Shared with me ([shared]: shared with the user) or No category, or one of
 * [choices], the user's categories; [current] checked. [onPick] files it there.
 */
// @feature:habits.watch @feature:habits.categories
@Composable
fun RoutineFile(choices: List<CategoryChoice>, current: String?, shared: Boolean = true, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("routine-file")) {
        Txt(
            stringResource(R.string.habit_category),
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
            maxLines = atLarge(),
        )
        val untitled = stringResource(R.string.untitled)
        val none = stringResource(if (shared) R.string.routines_shared_with_me else R.string.habit_drop_no_category)
        val rows = listOf<Pair<String?, String>>(null to none) + choices.map { it.id to it.name.ifEmpty { untitled } }
        for ((id, label) in rows) {
            DropdownMenuItem(
                text = { Txt(label, Type.row, c.foreground, maxLines = atLarge()) },
                onClick = { onPick(id) },
                modifier = Modifier.testTag("routine-file-${id ?: "none"}").semantics { selected = id == current },
                leadingIcon = { Ico(if (id == null && shared) LucidePaths.UserRoundGroup else LucidePaths.Rows3, c.mutedForeground, 18.dp) },
                trailingIcon = if (id == current) ({ Ico(LucidePaths.Check, c.primaryText, 18.dp) }) else null,
                contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
            )
        }
    }
}

/** A row of the menu: stock M3, our icon. */
@Composable
private fun Item(icon: List<String>, label: String, ink: Color, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Txt(label, Type.row, ink, maxLines = atLarge()) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
        leadingIcon = { Ico(icon, ink, 18.dp) },
        contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
    )
}

/**
 * Stop watching's or Leave routine's question (`LeaveListDialog.svelte` for a routine's list, stock
 * M3): it goes from the Routines page, and [owner] (else its owner) can invite the user again.
 */
// @feature:habits.watch
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun RoutineLeaveDialog(name: String, watched: Boolean, owner: String?, onDismiss: () -> Unit, onLeave: () -> Unit) {
    val c = LocalColors.current
    val shown = name.ifEmpty { stringResource(R.string.untitled) }
    // The theme's dialog: the popover, its corners and text colours (ui/Material.kt).
    AlertDialog(
        onDismissRequest = onDismiss,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("routine-leave-dialog"),
        title = { Text(stringResource(if (watched) R.string.unwatch_title else R.string.leave_title, shown)) },
        text = { Text(if (owner != null) stringResource(R.string.unwatch_desc, owner) else stringResource(R.string.unwatch_desc_owner)) },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
        },
        confirmButton = {
            TextButton(onClick = onLeave, modifier = Modifier.testTag("routine-leave-yes")) {
                Text(stringResource(if (watched) R.string.routine_unwatch else R.string.routine_leave), color = c.destructive)
            }
        },
    )
}
