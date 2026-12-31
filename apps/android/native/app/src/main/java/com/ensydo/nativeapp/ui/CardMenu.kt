package com.ensydo.nativeapp.ui

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.padding
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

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
    /** What it opens to pick from, as a page of the same sheet; else [onClick] opens it. */
    val sub: List<CardMenuEntry> = emptyList(),
    /** False: shown greyed out, in its place. */
    val enabled: Boolean = true,
    /** What's set: in its name's place on a tile, under it in a list ("2 tags", "Pinned"). */
    val note: String? = null,
    /** Its own page of the same sheet (CardPages.kt); else [onClick] opens it as a sheet. */
    val page: SheetPageBody? = null,
    /** The menu stays open and shows what it changed (wM1LjWFu); else a tap closes it, as the work goes on in the task. */
    val stays: Boolean = false,
    /** One of the card's `moreEntries` that can come a frame late: after the card's own, so it moves none of them. */
    val late: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * The ⋯ sheet (the web's phone sheet for the task's menu), as pages ([CardMenuPages]). [onPick] gets a tapped entry
 * that opens no page, and closes the sheet unless it [CardMenuEntry.stays].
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
    /** The task's name: the sheet's head. */
    title: String? = null,
    /** What its Set rows show and do. */
    set: MenuSet = MenuSet(),
    /** Opens another task from a page of it ([SheetNav.openTask]). */
    onOpenTask: (id: String) -> Unit = {},
) {
    val held = rememberHeld(visible, entries)
    val heldSet = rememberHeld(visible, set)
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        CardMenuPages(held, onPick, title?.ifEmpty { null } ?: stringResource(heading), headingTag, heldSet, onDismiss, onOpenTask)
    }
}

/** [Sub] is one level under the menu, [Deep] two (what More opens). */
private enum class CardMenuPage { Menu, Sub, Deep }

/**
 * The menu ([CardMenuAll]), and what each of them opens as a page over it.
 * One rule for all of them (docs/decisions/a-task-sub-menu-is-a-page-of-its-menu.md): the arrow and
 * the back gesture go one level up, so does a pick that leaves nothing more to pick, and
 * [onDismiss] (swiped down, or the work goes on elsewhere) closes it all.
 */
@Composable
internal fun CardMenuPages(
    all: List<CardMenuEntry>,
    onPick: (CardMenuEntry) -> Unit,
    title: String,
    headingTag: String,
    set: MenuSet = MenuSet(),
    onDismiss: () -> Unit = {},
    onOpenTask: (id: String) -> Unit = {},
) {
    val entries = withMore(all, stringResource(R.string.more))
    // The entries whose pages are open; they stay while those slide out.
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    var deep by rememberSaveable { mutableStateOf<String?>(null) }
    var stack by rememberSaveable { mutableStateOf(listOf(CardMenuPage.Menu)) }
    fun entry(id: String?) = entries.firstOrNull { it.id == id } ?: entries.firstNotNullOfOrNull { e -> e.sub.firstOrNull { it.id == id } }
    fun pageOf(id: String?) = if (id == "when" && set.whenPage != null) set.whenPage else entry(id)?.page
    // One level up from [from]: nothing more when it's on its way out already (a second tap).
    fun up(from: CardMenuPage) {
        if (stack.last() == from) stack = stack.dropLast(1)
    }
    fun open(e: CardMenuEntry) {
        if (pageOf(e.id) == null && e.sub.isEmpty()) {
            onPick(e)
        } else if (stack.size == 1) {
            shown = e.id
            stack = listOf(CardMenuPage.Menu, CardMenuPage.Sub)
        } else if (stack.size == 2) {
            deep = e.id
            stack = listOf(CardMenuPage.Menu, CardMenuPage.Sub, CardMenuPage.Deep)
        }
    }
    SheetPages(stack, onBack = { if (stack.size > 1) stack = stack.dropLast(1) }) { page ->
        val c = LocalColors.current
        val scrolls = Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)
        if (page != CardMenuPage.Menu) {
            val id = if (page == CardMenuPage.Sub) shown else deep
            val nav = SheetNav({ up(page) }, { up(page) }, onDismiss, onOpenTask)
            val body = pageOf(id)
            val from = entry(id)
            if (body != null) {
                body(nav)
            } else if (from != null && from.sub.isNotEmpty()) {
                PickPage(from.label, from.id + "-menu", nav) {
                    PickGroup(
                        from.sub.map { e ->
                            PickRow(
                                "menu-" + e.id,
                                e.label,
                                note = e.note,
                                checked = e.checked,
                                opens = e.page != null || e.sub.isNotEmpty(),
                                enabled = e.enabled,
                                icon = { Ico(e.icon, c.mutedForeground, 20.dp) },
                            ) { open(e) }
                        },
                    )
                }
            } else {
                // What it opened isn't there any more (the task changed elsewhere).
                LaunchedEffect(Unit) { up(page) }
            }
            return@SheetPages
        }
        SheetHead(title, tag = headingTag)
        CardMenuAll(entries, set, onPick = ::open, scrolls)
    }
}
