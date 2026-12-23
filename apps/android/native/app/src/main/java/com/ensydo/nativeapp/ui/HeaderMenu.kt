package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.screens.list.PageFilterMenuRow
import com.ensydo.nativeapp.screens.share.ShareListRow
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.FileDown
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Settings2
import com.ensydo.nativeapp.ui.lucide.Trash2
import kotlinx.coroutines.launch

/** The ⋮ card: pops from the header's right edge ([HeaderCard]). */
@Composable
internal fun HeaderMenuLayer(ui: Chrome, state: UiState, vm: AppViewModel) {
    val c = LocalColors.current
    HeaderCard(open = ui.headerMenu == HeaderMenu.More, onDismiss = { ui.headerMenu = null }) {
        // Filter tasks (the web's ⋯ `menu-filter`, F): first, as there.
        // @feature:views.page-filter
        PageFilterMenuRow(ui) { ui.headerMenu = null }
        if (ui.viewInMore) MenuRow(LucidePaths.Settings2, stringResource(R.string.view_options), tag = "menu-view-options") { ui.headerMenu = HeaderMenu.View }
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
        // A copy right below it, the Inbox's too (not of an archived list, as on the web).
        // @feature:lists.duplicate
        val copied = ui.listShown?.takeIf { !it.archived && state.spaceId == it.id }
        if (copied != null) {
            val original = when {
                copied.inbox -> stringResource(R.string.list_inbox)
                else -> copied.name.ifEmpty { stringResource(R.string.untitled) }
            }
            val copyName = stringResource(R.string.list_copy_name, original)
            MenuRow(LucidePaths.Copy, stringResource(R.string.duplicate), tag = "list-duplicate") {
                ui.headerMenu = null
                vm.duplicateList(copied.id, copyName)
            }
        }
        // Export as JSON or CSV, any list's, the Inbox's and an archived one's too (the web's Copies ▸ Export).
        // @feature:lists.export
        val exported = ui.listShown?.takeIf { state.spaceId == it.id }
        if (exported != null) {
            ExportRows { kind ->
                ui.headerMenu = null
                vm.exportList(exported.id, kind)
            }
        }
        // Copy link, any list's, the Inbox's too (the web's list ⋯).
        // @feature:views.url-links
        if (exported != null) CopyLinkRow { ui.headerMenu = null; vm.copyLink(exported.id) }
        // The list's own entries (the web's list ⋯ menu), on a list but the Inbox.
        // @feature:lists.menu
        val list = ui.listShown?.takeIf { !it.inbox && state.spaceId == it.id }
        if (list != null) {
            MenuRow(LucidePaths.Pencil, stringResource(R.string.list_edit), tag = "list-menu-edit") {
                ui.headerMenu = null
                ui.sheet = SheetKind.EditList
            }
            // Share… (the web's list ⋯): inviting people to it; an account's (a local profile has no one to invite).
            // @feature:share.invite-by-email
            if (state.session?.local == false) {
                ShareListRow {
                    ui.headerMenu = null
                    ui.sheet = SheetKind.ShareList
                }
            }
            // Move to area (the web's list ⋯ submenu), archived lists too: the core's choices, each
            // saying what it asks first (sharing it with a shared area, or whether it stays shared).
            // @feature:areas.move-list
            if (list.moveTargets.isNotEmpty()) {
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
        MenuRow(
            LucidePaths.RefreshCw,
            stringResource(R.string.sync_now),
            tag = "sync-now",
            sub = if (state.syncStatus == "error") stringResource(R.string.account_error_head) else null,
            subTag = "sync-status",
        ) { vm.sync() }
    }
}

/** The ⋮ card's Export as JSON and as CSV (the web's `list-export-json`, `list-export-csv`): [onExport] gets `json` or `csv`. */
// @feature:lists.export
@Composable
internal fun ExportRows(onExport: (kind: String) -> Unit) {
    MenuRow(LucidePaths.FileDown, stringResource(R.string.export_json_as), tag = "list-export-json") { onExport("json") }
    MenuRow(LucidePaths.FileDown, stringResource(R.string.export_csv_as), tag = "list-export-csv") { onExport("csv") }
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
    icon: List<String>,
    label: String,
    tag: String,
    sub: String? = null,
    subTag: String? = null,
    ink: Color? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(if (sub != null) 56.dp else 44.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink ?: c.foreground, 18.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Txt(label, Type.row, ink ?: c.foreground)
                if (sub != null) {
                    Txt(sub, Type.xs, c.mutedForeground, if (subTag != null) Modifier.testTag(subTag) else Modifier)
                }
            }
        }
    }
}
