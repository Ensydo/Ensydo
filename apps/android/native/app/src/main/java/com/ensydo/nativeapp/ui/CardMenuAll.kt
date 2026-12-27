package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.ui.dates.QuickDay
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Signature
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.lucide.Sunrise
import com.ensydo.nativeapp.ui.lucide.User
import kotlinx.coroutines.delay

// The task card's ⋯ with everything in it at once, as the web's menu on a desktop (TaskMenuBody):
// the usual days and the priorities one tap each. Three orders to pick from (DevSwitches.Sheets,
// D, E and F), all in the look of [SheetLook.Tiles].

/** The orders to pick from. */
enum class MenuOrder {
    /** The web's: what can be added, what can be set, the task's own, then the rest as rows. */
    Desktop,

    /** What's picked most first, and the rest two to a row: all of it on one screen. */
    QuickFirst,

    /** [Desktop] with the rest behind More, a page of the same sheet. */
    DesktopMore,
}

/** The order picked in Settings › Developer; null: the menu as [sheetLook] has it. */
@Composable
fun menuOrder(): MenuOrder? = when (devPick(DevSwitches.Sheets)) {
    "D" -> MenuOrder.Desktop
    "E" -> MenuOrder.QuickFirst
    "F" -> MenuOrder.DesktopMore
    else -> null
}

/** What the rows of Set show and do in one tap, beside the menu's entries, whose pages they open. */
@Immutable
class MenuSet(
    /** There's a When row: not for a note. */
    val dated: Boolean = false,
    /** The When row's page; null: [onWhen] opens it. */
    val whenPage: SheetPageBody? = null,
    val onWhen: () -> Unit = {},
    val whenChip: WhenChip? = null,
    /** "late", "now" or null, as the When chip's. */
    val tone: String? = null,
    /** Today, This Evening, Tomorrow (the When picker's quick days). */
    val days: List<QuickDay> = emptyList(),
    val onDay: (QuickDay) -> Unit = {},
    /** The priorities, high to none; empty: can't be set. */
    val priorities: List<CardMenuEntry> = emptyList(),
    val assignee: CardAssignee? = null,
    /** There's an Assignee row: not where the list doesn't let the user assign. */
    val assigns: Boolean = false,
    /** Opens the choice of people where the entry has no page. */
    val onAssign: () -> Unit = {},
)

private val ADD = listOf("subtask", "checklist", "tags", "comment", "attach", "drawing")
private val TASK = listOf("done", "pin", "move", "copy-link", "duplicate")
private val SET = setOf("when", "priority", "assign")
private val GAP = 2.dp

/** It has a tile or a row of its own in every order. */
private val CardMenuEntry.hasPlace get() = id in ADD || id in TASK || id in SET

/** [entries] as [order] shows them: with [MenuOrder.DesktopMore] what has no tile or row of its own goes into [more]. */
internal fun ordered(order: MenuOrder, entries: List<CardMenuEntry>, more: String): List<CardMenuEntry> {
    if (order != MenuOrder.DesktopMore) return entries
    val rest = entries.filter { !it.hasPlace && !it.destructive }
    if (rest.isEmpty()) return entries
    return entries.filter { it.hasPlace } + CardMenuEntry("more", more, LucidePaths.Ellipsis, sub = rest) {} + entries.filter { it.destructive }
}

/**
 * What a new task's ⋯ can add before it's saved, beside its tags: the same tiles as a saved task's,
 * without the subtask and the comment, which need the task itself.
 */
// @feature:tasks.add-card-picks
@Composable
internal fun draftMenuAdd(checklist: Boolean, onChecklist: () -> Unit, attachFrom: List<CardMenuEntry>, onDraw: (() -> Unit)?): List<CardMenuEntry> = listOf(
    CardMenuEntry("checklist", stringResource(R.string.tile_checklist), LucidePaths.ListChecks, enabled = checklist, onClick = onChecklist),
    CardMenuEntry("attach", stringResource(R.string.tile_attach), LucidePaths.Paperclip, sub = attachFrom, enabled = attachFrom.isNotEmpty()) {},
    CardMenuEntry("drawing", stringResource(R.string.tile_drawing), LucidePaths.Signature, enabled = onDraw != null) { onDraw?.invoke() },
)

/** The menu's body in [order]. [onPick] gets a tapped entry, which may open a page. */
@Composable
internal fun CardMenuAll(order: MenuOrder, entries: List<CardMenuEntry>, set: MenuSet, onPick: (CardMenuEntry) -> Unit, modifier: Modifier = Modifier) {
    val byId = entries.associateBy { it.id }
    val add = ADD.mapNotNull(byId::get)
    val task = TASK.mapNotNull(byId::get)
    val rest = entries.filter { !it.hasPlace }
    // Large text or a small phone: the one-tap choices go under their row, as on the web.
    val narrow = LocalConfiguration.current.screenWidthDp < NARROW * LocalDensity.current.fontScale
    val desktop = order != MenuOrder.QuickFirst
    // A new task's four: one row, or two of two (never three and a wide one).
    val addCols = if (add.size != 4) null else if (desktop && !narrow) 4 else 2
    Column(modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (desktop) {
            Group(R.string.menu_group_add) { TileGrid(add, addCols ?: 3, stacked = true, onPick) }
            Group(R.string.menu_group_set) { SetRows(set, narrow, onPick) }
            // (A new task has nothing of its own yet.)
            if (task.isNotEmpty()) Group(R.string.menu_group_task) { TileGrid(task, if (narrow) 3 else task.size, stacked = true, onPick) }
            val rows = rest.filter { !it.destructive }
            if (rows.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                rows.forEachIndexed { i, e -> EntryTile(e, joinedShape(i, rows.size), stacked = false, onPick, Modifier.fillMaxWidth()) }
            }
        } else {
            SetRows(set, narrow, onPick)
            if (task.isNotEmpty()) TileGrid(task, if (narrow) 3 else task.size, stacked = true, onPick)
            TileGrid(add, addCols ?: if (narrow) 2 else 3, stacked = false, onPick)
            if (rest.any { !it.destructive }) TileGrid(rest.filter { !it.destructive }, if (narrow) 1 else 2, stacked = false, onPick)
        }
        // On its own, so nothing else is tapped for it.
        rest.filter { it.destructive }.forEach { EntryTile(it, joinedShape(0, 1), stacked = false, onPick, Modifier.fillMaxWidth()) }
    }
}

/** Below this many dp (times the text's growth) a row has no room for its choices beside it. */
internal const val NARROW = 330

@Composable
private fun Group(name: Int, content: @Composable () -> Unit) {
    Column {
        Txt(stringResource(name), Type.label, LocalColors.current.mutedForeground, Modifier.padding(start = 8.dp, bottom = 6.dp).semantics { heading() })
        content()
    }
}

/** [entries] as joined tiles, [cols] to a row; a last row that isn't full shares its width. */
@Composable
private fun TileGrid(entries: List<CardMenuEntry>, cols: Int, stacked: Boolean, onPick: (CardMenuEntry) -> Unit) {
    val rows = entries.chunked(cols.coerceAtLeast(1))
    Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
        rows.forEachIndexed { r, row ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                row.forEachIndexed { i, e ->
                    EntryTile(e, joinedShape(r, rows.size, i, row.size), stacked, onPick, Modifier.weight(1f).fillMaxHeight(), tight = cols > 1)
                }
            }
        }
    }
}

/** One entry on its own surface: the icon over its name ([stacked]) or before it. */
@Composable
private fun EntryTile(e: CardMenuEntry, shape: Shape, stacked: Boolean, onPick: (CardMenuEntry) -> Unit, modifier: Modifier, tight: Boolean = false) {
    val c = LocalColors.current
    val text = if (e.destructive) c.destructive else c.foreground
    val icon = if (e.destructive) c.destructive else if (stacked) c.foreground else c.mutedForeground
    // The link's own word that it's copied: the note at the bottom is behind the sheet.
    var copied by remember { mutableIntStateOf(0) }
    LaunchedEffect(copied) {
        if (copied == 0) return@LaunchedEffect
        delay(COPIED_MS)
        copied = 0
    }
    val note = if (copied > 0) stringResource(R.string.action_copied) else e.note
    PressBox(
        onClick = {
            if (e.id == "copy-link") copied++
            onPick(e)
        },
        enabled = e.enabled,
        modifier = modifier.testTag("menu-" + e.id).semantics {
            if (!e.enabled) disabled()
            // What's set stands in the name's place: both are said.
            if (note != null) {
                contentDescription = e.label
                stateDescription = note
            }
        },
        shape = shape,
        fill = c.item,
        contentAlignment = if (stacked) Alignment.Center else Alignment.CenterStart,
    ) {
        // What can't be used is there, greyed out, in its place (as on the web).
        val off = if (e.enabled) Modifier else Modifier.alpha(0.38f)
        if (stacked) {
            Column(
                off.heightIn(min = 72.dp).padding(horizontal = 2.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
            ) {
                Ico(if (copied > 0) LucidePaths.Check else e.icon, icon, 22.dp)
                Txt(note ?: shortName(e), Type.rowMeta, text, align = TextAlign.Center)
            }
        } else {
            Row(
                off.heightIn(min = 52.dp).padding(horizontal = if (tight) 12.dp else 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (tight) 10.dp else 14.dp),
            ) {
                Ico(if (copied > 0) LucidePaths.Check else e.icon, icon, if (tight) 20.dp else 22.dp)
                Txt(note.takeIf { tight } ?: shortName(e), if (tight) Type.body else Type.rowTitle, text, Modifier.weight(1f), maxLines = 2)
                if ((e.page != null || e.sub.isNotEmpty()) && !tight) Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
            }
        }
    }
}

/** How long the link's tile says it's copied. */
private const val COPIED_MS = 1_600L

/** An entry's name on a tile: the web's short ones. */
@Composable
private fun shortName(e: CardMenuEntry): String = when (e.id) {
    "tags" -> stringResource(R.string.tile_tag)
    "move" -> stringResource(R.string.tile_move)
    "copy-link" -> stringResource(R.string.tile_link)
    else -> e.label
}

/** When, Priority and Assignee: each a row with its choices beside it, one tap each. */
@Composable
private fun SetRows(set: MenuSet, narrow: Boolean, onPick: (CardMenuEntry) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val rows = buildList<@Composable (row: Int, rows: Int) -> Unit> {
        if (set.dated) {
            val days = set.days.filter { it.kind in DAYS }
            val value = set.whenChip?.let { w -> w.start?.let { words.span(it, w.ends, w.lastDay) } ?: w.deadline?.let { words.deadline(it, w.left) } }
            val ink = when (set.tone) {
                "late" -> c.destructive
                "now" -> c.info
                else -> c.mutedForeground
            }
            val row = CardMenuEntry("when", stringResource(R.string.`when`), LucidePaths.CalendarDays, onClick = set.onWhen)
            val label: @Composable RowScope.(Shape) -> Unit = { s -> Label(row, s, onPick, value ?: stringResource(R.string.value_none), if (value != null) ink else null) }
            val picks: @Composable RowScope.(Int, Int, Int, Int) -> Unit = { r, n, from, cols ->
                days.forEachIndexed { i, d ->
                    val (name, icon) = when (d.kind) {
                        "today" -> stringResource(R.string.day_today) to LucidePaths.Sun
                        "evening" -> stringResource(R.string.quick_evening) to LucidePaths.Moon
                        else -> stringResource(R.string.day_tomorrow) to LucidePaths.Sunrise
                    }
                    val e = CardMenuEntry("day-" + d.kind, name, icon, checked = d.on, stays = true) { set.onDay(d) }
                    Choice(e, joinedShape(r, n, from + i, cols), narrow, onPick)
                }
            }
            if (!narrow) {
                add { r, n -> Line { label(joinedShape(r, n, 0, 1 + days.size)); picks(r, n, 1, 1 + days.size) } }
            } else {
                add { r, n -> Line { label(joinedShape(r, n)) } }
                if (days.isNotEmpty()) add { r, n -> Line { picks(r, n, 0, days.size) } }
            }
        }
        // @feature:tasks.priority
        if (set.priorities.isNotEmpty()) {
            val row = CardMenuEntry("priority", stringResource(R.string.priority), LucidePaths.Flag) {}
            add { r, n ->
                Line {
                    // Narrow: only the flags, which say it all (the web's).
                    val from = if (narrow) 0 else 1
                    val cols = from + set.priorities.size
                    if (!narrow) Label(row, joinedShape(r, n, 0, cols), onPick, set.priorities.firstOrNull { it.checked }?.label)
                    set.priorities.forEachIndexed { i, p -> Choice(p, joinedShape(r, n, from + i, cols), narrow, onPick, flag = true) }
                }
            }
        }
        if (set.assigns) {
            val row = CardMenuEntry("assign", stringResource(R.string.assignee_label), LucidePaths.User, onClick = set.onAssign)
            add { r, n -> Line { Label(row, joinedShape(r, n), onPick, set.assignee?.name ?: stringResource(R.string.page_nobody), null, set.assignee, opens = true) } }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(GAP)) { rows.forEachIndexed { i, r -> r(i, rows.size) } }
}

private val DAYS = setOf("today", "evening", "tomorrow")

@Composable
private fun Line(content: @Composable RowScope.() -> Unit) =
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(GAP), content = content)

/** A Set row's name, with what's set under it: a tap opens its page. */
@Composable
private fun RowScope.Label(
    e: CardMenuEntry,
    shape: Shape,
    onPick: (CardMenuEntry) -> Unit,
    value: String? = null,
    valueInk: Color? = null,
    face: CardAssignee? = null,
    opens: Boolean = false,
) {
    val c = LocalColors.current
    PressBox({ onPick(e) }, Modifier.weight(1f).fillMaxHeight().testTag("menu-" + e.id), shape, fill = c.item, contentAlignment = Alignment.CenterStart) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = ROW).padding(start = 16.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (face != null) PersonAvatar(face, with(LocalDensity.current) { 22.sp.toDp() }) else Ico(e.icon, valueInk ?: c.mutedForeground, 22.dp)
            Column(Modifier.weight(1f)) {
                Txt(e.label, Type.rowTitle, c.foreground)
                if (!value.isNullOrEmpty()) Txt(value, Type.rowMeta, valueInk ?: c.mutedForeground, Modifier.testTag("menu-${e.id}-value"))
            }
            if (opens) Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
        }
    }
}

/** A choice of a Set row, one tap: an icon of its own, with its name under it where there's room ([wide]). */
@Composable
private fun RowScope.Choice(e: CardMenuEntry, shape: Shape, wide: Boolean, onPick: (CardMenuEntry) -> Unit, flag: Boolean = false) {
    val c = LocalColors.current
    val name = e.label
    // What's set is tinted, a flag in its own colour; no priority is no mark at all.
    val ink = e.tint ?: if (flag) c.mutedForeground else if (e.checked) c.primaryText else c.foreground
    val on = e.checked && (e.tint != null || !flag)
    PressBox(
        onClick = { onPick(e) },
        modifier = (if (wide) Modifier.weight(1f) else Modifier.widthIn(min = CHOICE))
            .fillMaxHeight()
            .heightIn(min = ROW)
            .testTag("menu-" + e.id)
            .semantics {
                contentDescription = name
                selected = e.checked
            },
        shape = shape,
        fill = if (on) (e.tint ?: c.primary).copy(alpha = if (c.dark) 0.24f else 0.16f).compositeOver(c.item) else c.item,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Ico(e.icon, ink, 22.dp, fillAlpha = if (e.tint != null) 1f else 0f)
            if (wide && !flag) Txt(name, Type.rowMeta, c.foreground)
        }
    }
}

private val ROW: Dp = 56.dp
private val CHOICE: Dp = 52.dp
