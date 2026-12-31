package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.screens.tags.TagRemoveRow
import com.ensydo.nativeapp.screens.list.PageFilterMenuRow
import com.ensydo.nativeapp.screens.share.ShareListRow
import com.ensydo.nativeapp.screens.tags.TagMenuRows
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.ExportAsk
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.links.CopyLinkRow
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Settings2
import com.ensydo.nativeapp.ui.lucide.Trash2
import kotlinx.coroutines.launch

/**
 * The ⋮ card: pops from the header's right edge ([HeaderCard]). The page's own entries only: Sync
 * now is the account sheet's (sN06fpU9), so a page without any has no ⋮ ([Page]'s `more`).
 */
@Composable
internal fun HeaderMenuLayer(ui: Chrome, state: UiState, vm: AppViewModel) {
    val c = LocalColors.current
    HeaderCard(open = ui.headerMenu == HeaderMenu.More, onDismiss = { ui.headerMenu = null }, side = ui.headSide) {
        // The list's own entries in the web's groups (`ListMenuItems.svelte`): Edit and the
        // description; Share, Copy link, Notifications; Move to area, Copy & export; Archive and
        // Delete (the owner's). Copy link and Copy & export for the Inbox too.
        // @feature:lists.menu
        val shown = ui.listShown?.takeIf { state.spaceId == it.id }
        val list = shown?.takeIf { !it.inbox }
        // A saved filter's own entries, as its ⋯ on the web: Edit first, Delete last.
        // @feature:views.saved-filters
        val filter = ui.filterShown
        // A tag's own entries, as its ⋯ on the web: its colour, Rename, Remove from all tasks last.
        // @feature:tags.view
        val tag = ui.tagPage
        MenuGroups(
            {
                // Filter tasks (the web's ⋯ `menu-filter`, F): first, as there.
                // @feature:views.page-filter
                PageFilterMenuRow(ui) { ui.headerMenu = null }
                if (ui.viewInMore) MenuRow(LucidePaths.Settings2, stringResource(R.string.view_options), tag = "menu-view-options") { ui.headerMenu = HeaderMenu.View }
            },
            {
                if (list != null) {
                    MenuRow(LucidePaths.Pencil, stringResource(R.string.list_edit), tag = "list-menu-edit") {
                        ui.headerMenu = null
                        ui.sheet = SheetKind.EditList
                    }
                }
                if (filter != null) {
                    MenuRow(LucidePaths.Pencil, stringResource(R.string.filter_edit), tag = "filter-menu-edit") {
                        ui.headerMenu = null
                        ui.openFilterEditor(filter)
                    }
                }
                TagMenuRows(tag) { ui.headerMenu = null }
                ui.listDescribed?.let { described ->
                    MenuRow(
                        LucidePaths.NotebookText,
                        stringResource(if (described) R.string.list_notes_edit else R.string.list_notes_add),
                        tag = "list-notes",
                    ) {
                        ui.headerMenu = null
                        ui.describe = System.nanoTime()
                    }
                }
                // @feature:lists.shopping
                ui.setShopping?.takeIf { list != null && !list.archived && (list.shopping || !list.notebook) }?.let { set ->
                    ShoppingListRow(list?.shopping == true) { on ->
                        ui.headerMenu = null
                        set(on)
                    }
                }
            },
            {
                // Share… (the web's list ⋯): inviting people to it; in a local profile, why that needs sync.
                // @feature:share.invite-by-email @feature:onboarding.local-mode
                if (list != null && state.session != null) {
                    val untitled = stringResource(R.string.untitled)
                    ShareListRow {
                        ui.headerMenu = null
                        if (state.localProfile) ui.syncNeeded = list.name.ifEmpty { untitled } else ui.sheet = SheetKind.ShareList
                    }
                }
                // Copy link, any list's, the Inbox's too (the web's list ⋯).
                // @feature:views.url-links
                if (shown != null) CopyLinkRow { ui.headerMenu = null; vm.copyLink(shown.id) }
                // A shared list's Notifications: how much of what others do in it is told.
                // @feature:lists.notifications
                val notify = list?.notify
                if (list != null && notify != null) {
                    ListNotifyRow(notify) { level ->
                        ui.headerMenu = null
                        vm.setNotifyLevel(list.id, level)
                    }
                }
            },
            {
                // Move to area (the web's list ⋯ submenu), archived lists too: the core's choices, each
                // saying what it asks first (sharing it with a shared area, or whether it stays shared).
                // @feature:areas.move-list
                if (list != null && list.moveTargets.isNotEmpty()) {
                    var moving by remember { mutableStateOf(false) }
                    Box {
                        MenuRow(LucidePaths.FolderInput, stringResource(R.string.area_move_to), tag = "list-menu-area") { moving = true }
                        MoveToAreaMenu(moving, list.moveTargets, onDismiss = { moving = false }) { t ->
                            moving = false
                            ui.headerMenu = null
                            vm.moveToArea(AreaMove(list.id, t.id, ask = t.ask, listName = list.name, areaName = t.name))
                        }
                    }
                }
                // Copy & export: a copy right below it, the Inbox's too (not of an archived list, as on
                // the web), Save as template and Export as JSON or CSV, any list's.
                // @feature:lists.duplicate @feature:lists.export @feature:settings.templates
                if (shown != null) {
                    val original = when {
                        shown.inbox -> stringResource(R.string.list_inbox)
                        else -> shown.name.ifEmpty { stringResource(R.string.untitled) }
                    }
                    val copyName = stringResource(R.string.list_copy_name, original)
                    ListCopiesRow(
                        onDuplicate = if (shown.archived) null else ({ ui.headerMenu = null; vm.duplicateList(shown.id, copyName) }),
                        onSaveTemplate = { ui.headerMenu = null; vm.saveTemplate(shown.id, original) },
                    ) { kind ->
                        ui.headerMenu = null
                        vm.exportList(shown.id, kind)
                    }
                }
            },
            {
                // Archive and Delete: the owner's (a list shared with the user is left from its Share sheet).
                if (list != null && !list.member) {
                    MenuRow(
                        LucidePaths.Archive,
                        stringResource(if (list.archived) R.string.unarchive_list else R.string.archive_list),
                        tag = "list-menu-archive",
                    ) {
                        ui.headerMenu = null
                        vm.archiveList(list.id, !list.archived)
                    }
                    MenuRow(LucidePaths.Trash2, stringResource(R.string.action_delete), tag = "list-menu-delete", ink = c.destructive) {
                        ui.headerMenu = null
                        vm.trashList(list.id)
                    }
                }
                if (filter != null) {
                    MenuRow(LucidePaths.Trash2, stringResource(R.string.action_delete), tag = "filter-menu-delete", ink = c.destructive) {
                        ui.headerMenu = null
                        vm.trashFilter(filter)
                    }
                }
                TagRemoveRow(tag, onClose = { ui.headerMenu = null }, onRemove = vm::removeShownTag)
            },
        )
    }
}

/**
 * Opens the system's Save picker for a list's export ([ask], once: [onAsked]) with the core's file
 * name; where the user put it goes to [onPicked] (null: cancelled).
 */
// @feature:lists.export
@Composable
internal fun ExportSaver(ask: ExportAsk?, onAsked: (ExportAsk) -> Unit, onPicked: (android.net.Uri?) -> Unit) {
    val json = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { onPicked(it) }
    val csv = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { onPicked(it) }
    LaunchedEffect(ask) {
        val a = ask?.takeUnless { it.asked } ?: return@LaunchedEffect
        onAsked(a)
        // No app to save documents with (a stripped-down device): nothing to save to.
        try {
            (if (a.kind == "csv") csv else json).launch(a.name)
        } catch (_: android.content.ActivityNotFoundException) {
            onPicked(null)
        }
    }
}

@Composable
internal fun MenuRow(
    /** Null: none, for a choice in words. */
    icon: List<String>?,
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    subTag: String? = null,
    ink: Color? = null,
    /** Something new waits there. */
    dot: Boolean = false,
    /** At its end: a check, a chevron. */
    end: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().heightIn(min = if (sub != null) 56.dp else 44.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Ico(icon, ink ?: c.foreground, 18.dp)
                Spacer(Modifier.width(12.dp))
            }
            Column(Modifier.weight(1f)) {
                // German at large text takes a second line.
                Txt(label, Type.row, ink ?: c.foreground, maxLines = 2)
                if (sub != null) {
                    Txt(sub, Type.xs, c.mutedForeground, if (subTag != null) Modifier.testTag(subTag) else Modifier)
                }
            }
            if (dot) Box(Modifier.size(8.dp).background(c.primary, CircleShape).testTag("$tag-dot"))
            end?.invoke()
        }
    }
}
