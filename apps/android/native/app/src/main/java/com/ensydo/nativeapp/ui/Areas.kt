package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.screens.list.MoveTarget
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.ArrowDown
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.UserPlus
import com.ensydo.nativeapp.ui.tokens.Radii

/** What an area's ⋯ sends (the core's `lists` events, off the main thread). */
class AreaActions(
    val edit: (BrowseArea) -> Unit,
    val move: (id: String, to: Int) -> Unit,
    val archive: (id: String, withLists: Boolean) -> Unit,
    val trash: (id: String, withLists: Boolean) -> Unit,
)

/** An area's choices in its ⋯ (the web's area menu: Edit, its place among the areas, Archive, Delete). */
sealed interface AreaPick {
    data object Edit : AreaPick
    data class Move(val up: Boolean) : AreaPick
    data object Archive : AreaPick
    data object Delete : AreaPick

    /** Share… (the web's list menu, an area's too): its Share sheet. */
    data object Share : AreaPick
}

/** The question an area's Archive or Delete asks when lists are inside it ([inside]: their names). */
@Immutable
data class AreaAsk(val id: String, val name: String, val inside: List<String>, val trash: Boolean)

/**
 * Browse's area ⋯ state: which area's menu is open, and the question its Archive or Delete asks
 * first when lists are inside it (AreaArchiveDialog, TrashListDialog), as the web's
 * `archiveList`/`confirmArchive` and `trashList`/`confirmTrash`.
 */
@Stable
class AreaMenus(val actions: AreaActions) {
    /** The area whose ⋯ sheet is open. */
    var open by mutableStateOf<String?>(null)
    var ask by mutableStateOf<AreaAsk?>(null)

    /** The area whose Share sheet is open. */
    var sharing by mutableStateOf<BrowseArea?>(null)

    /** The sheet's pick for [area]: a Move goes to the place next to its own (the core's [BrowseArea.movable]). */
    fun pick(area: BrowseArea, p: AreaPick) {
        open = null
        val id = area.id ?: return
        fun asked(trash: Boolean) = AreaAsk(id, area.name.orEmpty(), area.inside, trash)
        when (p) {
            AreaPick.Edit -> actions.edit(area)
            is AreaPick.Move -> area.movable?.let { m -> actions.move(id, if (p.up) m.at - 1 else m.at + 1) }
            AreaPick.Archive -> if (area.inside.isEmpty()) actions.archive(id, false) else ask = asked(trash = false)
            AreaPick.Delete -> if (area.inside.isEmpty()) actions.trash(id, false) else ask = asked(trash = true)
            AreaPick.Share -> sharing = area
        }
    }

    /** The question's answer: the lists go along ([withLists]) or leave the area; null: Cancel. */
    fun answer(withLists: Boolean?) {
        val a = ask ?: return
        ask = null
        if (withLists == null) return
        if (a.trash) actions.trash(a.id, withLists) else actions.archive(a.id, withLists)
    }
}

/**
 * An area's heading in Browse, over its lists: its icon and name on the same two edges as the
 * views' ([BrowseEdge]), so its lists' icons start under its name. A tap opens the area's page
 * ([onOpen]), which the chevron says, filled while that page shows ([current]); then its ⋯
 * ([onMenu]; none: no menu). Holding it is for the favourites ([onHold]).
 */
// @feature:areas.manage
@Composable
fun AreaHeading(name: String, id: String, current: Boolean = false, onOpen: () -> Unit = {}, icon: ListGlyph? = null, color: String? = null, legacy: Boolean = false, onHold: (() -> Unit)? = null, onMenu: (() -> Unit)?) {
    val c = LocalColors.current
    Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        PressBox(
            onClick = onOpen,
            modifier = Modifier.weight(1f).height(36.dp).testTag("area:$id"),
            shape = RoundedCornerShape(EnsydoTokens.radius.item),
            fill = if (current) c.sidebarAccent else Color.Transparent,
            contentAlignment = Alignment.CenterStart,
            onHold = onHold,
            holdLabel = if (onHold != null) stringResource(R.string.favourite_hold) else null,
        ) {
            Row(Modifier.padding(start = BrowseEdge.START, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                // Its icon (3KkysFsI: areas showed none), as the web's: an area's on a square in its
                // colour (AreaMark), a list heading a group (legacy nesting) as a list's.
                if (icon != null) {
                    if (legacy) ListMark(false, color, icon) else AreaMark(color, icon, size = BrowseEdge.MARK)
                    Spacer(Modifier.width(BrowseEdge.GAP))
                }
                Txt(name, Type.rowSemibold, c.foreground, Modifier.weight(1f, fill = false))
                Spacer(Modifier.width(4.dp))
                Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp)
            }
        }
        if (onMenu == null) return@Row
        val label = stringResource(R.string.area_menu)
        IconButton(onClick = onMenu, modifier = Modifier.testTag("area-menu-$id")) {
            Ico(LucidePaths.Ellipsis, c.subtleForeground, 16.dp, modifier = Modifier.semantics { contentDescription = label })
        }
    }
}

/**
 * An area's ⋯ (the web's area menu in a `MenuSheet`, here the app's stock sheet): its name, then
 * Edit area, Move up and Move down where [BrowseArea.movable] allows, and Archive and Delete when
 * the user owns it ([BrowseArea.mine]), and Share… when [canShare] (a member leaves from there).
 */
// @feature:areas.manage
@Composable
fun AreaMenu(area: BrowseArea, canShare: Boolean = false, onPick: (AreaPick) -> Unit) {
    val c = LocalColors.current
    val movable = area.movable
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("area-menu-sheet")) {
        Txt(
            area.name.orEmpty().ifEmpty { stringResource(R.string.untitled) },
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        )
        Item(LucidePaths.Pencil, stringResource(R.string.area_edit), c.foreground, "area-edit") { onPick(AreaPick.Edit) }
        // Share…: inviting to an area shares its lists (a local profile's says that needs sync).
        // @feature:share.area
        if (canShare) Item(LucidePaths.UserPlus, stringResource(R.string.share_list), c.foreground, "area-share") { onPick(AreaPick.Share) }
        if (movable != null && !movable.first) {
            Item(LucidePaths.ArrowUp, stringResource(R.string.section_move_up), c.foreground, "area-move-up") { onPick(AreaPick.Move(up = true)) }
        }
        if (movable != null && !movable.last) {
            Item(LucidePaths.ArrowDown, stringResource(R.string.section_move_down), c.foreground, "area-move-down") { onPick(AreaPick.Move(up = false)) }
        }
        // @feature:areas.archive-delete
        if (area.mine) {
            Item(LucidePaths.Archive, stringResource(R.string.archive_list), c.foreground, "area-archive") { onPick(AreaPick.Archive) }
            Item(LucidePaths.Trash2, stringResource(R.string.action_delete), c.destructive, "area-delete") { onPick(AreaPick.Delete) }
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

/**
 * An area's Archive or Delete with lists inside (the web's AreaArchiveDialog and TrashListDialog):
 * the lists named, then Cancel, Keep them (they leave the area first) and Archive or Delete them
 * too. [onAnswer] gets whether they go along.
 */
// @feature:areas.archive-delete
@OptIn(ExperimentalComposeUiApi::class, ExperimentalLayoutApi::class)
@Composable
fun AreaListsDialog(ask: AreaAsk, onAnswer: (withLists: Boolean) -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    val name = ask.name.ifEmpty { untitled }
    val names = ask.inside.joinToString(", ") { it.ifEmpty { untitled } }
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it. Its long text
        // would take the whole width: M3's 24 dp margin from the screen's edges instead.
        modifier = Modifier.padding(horizontal = 24.dp).semantics { testTagsAsResourceId = true }.testTag("area-lists-dialog"),
        properties = DialogProperties(usePlatformDefaultWidth = false),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(if (ask.trash) R.string.trash_inside_title else R.string.area_archive_title, name)) },
        text = { Text(stringResource(if (ask.trash) R.string.area_trash_desc else R.string.area_archive_desc, names)) },
        // The three in a row that wraps (the German words are long), Cancel first, as the web's.
        confirmButton = {
            FlowRow(horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onCancel, modifier = Modifier.testTag("area-lists-cancel")) {
                    Text(stringResource(R.string.action_cancel), color = c.foreground)
                }
                TextButton(onClick = { onAnswer(false) }, modifier = Modifier.testTag("area-lists-keep")) {
                    Text(stringResource(R.string.trash_inside_keep), color = c.foreground)
                }
                TextButton(onClick = { onAnswer(true) }, modifier = Modifier.testTag("area-lists-all")) {
                    Text(
                        stringResource(if (ask.trash) R.string.trash_inside_all else R.string.area_archive_all),
                        color = if (ask.trash) c.destructive else c.primaryText,
                    )
                }
            }
        },
    )
}

/**
 * A list's Move to area (the web's list ⋯ submenu): a stock Material 3 menu of the core's
 * [targets], the one it shows in checked; picking another gives it to [onPick] (which sends it
 * there, after that area's lists, or asks first when the target says so).
 */
// @feature:areas.move-list
@Composable
fun MoveToAreaMenu(expanded: Boolean, targets: List<MoveTarget>, onDismiss: () -> Unit, onPick: (MoveTarget) -> Unit) {
    val c = LocalColors.current
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("area-move-menu"),
    ) {
        for (a in targets) {
            DropdownMenuItem(
                text = { Text(a.name.ifEmpty { stringResource(R.string.untitled) }, maxLines = 1) },
                leadingIcon = { Ico(if (a.here) LucidePaths.Check else LucidePaths.Layers, if (a.here) c.foreground else c.mutedForeground, 18.dp) },
                onClick = { if (a.here) onDismiss() else onPick(a) },
                modifier = Modifier.testTag("area-move-to-${a.id}"),
            )
        }
    }
}
