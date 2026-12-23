package com.ensydo.nativeapp.ui

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.annotation.StringRes
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Check

/**
 * One entry of the task card's ⋯ sheet. The card has its own (Done, Pin, Delete); other features
 * add theirs through `TaskCardOverlay(moreEntries = …)`, built where the card is shown (App.kt),
 * and they appear after Pin, before Delete, as on the web's menu (TaskMenuBody).
 */
@Immutable
data class CardMenuEntry(
    /** Its test tag is `menu-<id>`. */
    val id: String,
    val label: String,
    /** A Lucide icon (`LucidePaths.…`). */
    val icon: List<String>,
    val destructive: Boolean = false,
    /** Its icon's colour, filled (a priority's flag), instead of the menu's. */
    val tint: Color? = null,
    /** The one now chosen (a picker's): a check after it. */
    val checked: Boolean = false,
    /**
     * The card closes first (as for ✓; a changed title is kept), then [onClick] runs. Else the card
     * stays open. A [destructive] one's card fades instead of riding back into a row that goes.
     */
    val closesCard: Boolean = false,
    /** What it opens to pick from, as a page of the same sheet in a [SheetLook]; else [onClick] opens it. */
    val sub: List<CardMenuEntry> = emptyList(),
    /** False: shown greyed out, in its place (only in a [MenuOrder]). */
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

/**
 * The ⋯ sheet (the web's phone sheet for the task's menu): the stock sheet ([EnsydoSheet]) with
 * stock menu items and our Lucide icons, under the group's heading. A tap closes the sheet.
 */
@Composable
fun CardMoreSheet(
    visible: Boolean,
    entries: List<CardMenuEntry>,
    onPick: (CardMenuEntry) -> Unit,
    onDismiss: () -> Unit,
    /** The heading over the entries, and the heading's test tag. */
    @StringRes heading: Int = R.string.menu_group_task,
    headingTag: String = "more-menu",
    /** The task's name: the head in a [SheetLook]. */
    title: String? = null,
    /** With a [MenuOrder] picked: everything at once, and what its Set rows show and do. */
    set: MenuSet? = null,
) {
    val look = sheetLook()
    if (look != null) {
        val held = rememberHeld(visible, entries)
        val heldSet = rememberHeld(visible, set)
        EnsydoSheet(visible = visible, onDismiss = onDismiss, look = look) {
            CardMenuPages(look, held, onPick, title?.ifEmpty { null } ?: stringResource(heading), headingTag, heldSet)
        }
        return
    }
    val c = LocalColors.current
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        Txt(
            stringResource(heading),
            Type.label,
            c.mutedForeground,
            Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 4.dp).testTag(headingTag),
        )
        // The entries scroll where they don't all fit (a small phone, large letters).
        SheetForm {
            for (e in entries) {
                val colors = menuItemColors(e.destructive)
                DropdownMenuItem(
                    text = { Text(e.label, maxLines = 1) },
                    leadingIcon = { Ico(e.icon, e.tint ?: colors.leadingIconColor, 20.dp, fillAlpha = if (e.tint != null) 1f else 0f) },
                    trailingIcon = if (e.checked) ({ Ico(LucidePaths.Check, LocalColors.current.primaryText, 18.dp) }) else null,
                    onClick = { onPick(e) },
                    colors = colors,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp).testTag("menu-" + e.id),
                )
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

private enum class CardMenuPage { Menu, Sub }

/** The menu in a [SheetLook]: its entries in groups, and what one of them picks from as a page over it. */
@Composable
internal fun CardMenuPages(look: SheetLook, all: List<CardMenuEntry>, onPick: (CardMenuEntry) -> Unit, title: String, headingTag: String, set: MenuSet? = null) {
    val order = menuOrder().takeIf { set != null }
    val entries = if (order == null) all else ordered(order, all, stringResource(R.string.more))
    // The entry whose page is open; it stays while that slides out.
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    var stack by rememberSaveable { mutableStateOf(listOf(CardMenuPage.Menu)) }
    SheetPages(stack, onBack = { stack = listOf(CardMenuPage.Menu) }) { page ->
        val c = LocalColors.current
        val sub = entries.firstOrNull { it.id == shown }
        if (page == CardMenuPage.Menu) {
            SheetHead(title, tag = headingTag)
        } else {
            SheetHead(sub?.label.orEmpty(), onBack = { stack = listOf(CardMenuPage.Menu) }, tag = sub?.let { it.id + "-menu" })
        }
        if (page == CardMenuPage.Menu && set != null && order != null) {
            CardMenuAll(
                order,
                entries,
                set,
                onPick = { e ->
                    if (e.sub.isEmpty()) {
                        onPick(e)
                    } else {
                        shown = e.id
                        stack = listOf(CardMenuPage.Menu, CardMenuPage.Sub)
                    }
                },
                Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp),
            )
            return@SheetPages
        }
        val listed = if (page == CardMenuPage.Menu) entries else sub?.sub.orEmpty()
        val rows = List(MENU_GROUPS) { g ->
            listed.filter { menuGroup(it.id) == g }.map { e ->
                SheetAction(
                    "menu-" + e.id,
                    e.label,
                    e.icon,
                    ink = e.tint ?: menuInk(e.id, c),
                    filled = e.tint != null,
                    checked = e.checked,
                    destructive = e.destructive,
                    opens = e.sub.isNotEmpty(),
                    quick = e.id in QUICK,
                ) {
                    if (e.sub.isEmpty()) {
                        onPick(e)
                    } else {
                        shown = e.id
                        stack = listOf(CardMenuPage.Menu, CardMenuPage.Sub)
                    }
                }
            }
        }
        SheetMenu(look, rows, Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp))
    }
}

/** The tiles of [SheetLook.Tiles]. */
private val QUICK = setOf("done", "pin", "tags", "priority", "move")

private const val MENU_GROUPS = 4

/** What belongs together: the task as it is, what it's marked with, what becomes of it, how it goes. */
private fun menuGroup(id: String) = when (id) {
    "done", "pin" -> 0
    "assign", "tags", "priority" -> 1
    "wontdo", "delete" -> 3
    else -> 2
}

private fun menuInk(id: String, c: EnsydoColors): Color? = when (id) {
    "done" -> c.success
    "pin" -> c.violet500
    "assign" -> c.info
    "tags" -> c.anytime
    "priority" -> c.warning
    "to-note", "to-task" -> c.amber500
    "move" -> c.primaryText
    "duplicate" -> c.blue500
    else -> null
}
