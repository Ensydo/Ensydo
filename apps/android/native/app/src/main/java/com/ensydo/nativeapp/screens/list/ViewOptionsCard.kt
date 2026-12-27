package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.material3.Slider
import com.ensydo.nativeapp.ui.Switch
import kotlin.math.roundToInt
import com.ensydo.nativeapp.screens.board.COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.MAX_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.MIN_COLUMN_WIDTH
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LARGE_FONT
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ArrowDownAZ
import com.ensydo.nativeapp.ui.lucide.ArrowDownWideNarrow
import com.ensydo.nativeapp.ui.lucide.ArrowUpNarrowWide
import com.ensydo.nativeapp.ui.lucide.Calendar
import com.ensydo.nativeapp.ui.lucide.CalendarClock
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.FolderTree
import com.ensydo.nativeapp.ui.lucide.GalleryVertical
import com.ensydo.nativeapp.ui.lucide.GripVertical
import com.ensydo.nativeapp.ui.lucide.History
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Minus
import com.ensydo.nativeapp.ui.lucide.Rows2
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.lucide.TextAlignStart
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * A list's View options as the web's phone card (ViewSheet's ViewCardOptions, ViewOptions
 * `inline`): on a board Cards; Sort (with its direction once it isn't Manual), Group, then More: Title lines,
 * the Description switch and what a board's tasks show; last, how the list stands against this device's defaults, with Reset
 * and Use for new lists. Everything shown is the core's [options]; a choice is the core's
 * applied view with that one part changed ([onView]). A smart view's ([smart]: Today, Upcoming,
 * Anytime, Someday) has no Use for new lists and no defaults line while the core names no change
 * (as the web's), no Description (its rows have none to show), and on Today the Overdue place
 * ([overdue]: top, under the routines, bottom).
 */
// @feature:views.options
@Composable
internal fun ViewOptionsCard(
    options: ListOptions,
    onView: (ViewConfig) -> Unit,
    onReset: (ViewConfig?) -> Unit,
    onUseForNew: (ViewConfig) -> Unit,
    moreOpen: Boolean = false,
    board: Boolean = false,
    onLayout: ((String) -> Unit)? = null,
    columnWidth: Int? = null,
    onColumnWidth: ((Int) -> Unit)? = null,
    onColumnWidthDrag: (Int) -> Unit = {},
    smart: Boolean = false,
    overdue: Boolean = false,
    /** A board's Completed column to choose (an area's board has none). */
    offersDone: Boolean = true,
    /** Layout offers Notebook too (a list's, 1Gbh2nbZ): whether it's one; null: no Notebook. */
    notebook: Boolean? = null,
) {
    val o = options
    var more by remember { mutableStateOf(moreOpen) }
    Column(Modifier.fillMaxWidth().testTag("view-card-options")) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (onLayout != null) {
                // @feature:board.columns
                Field(stringResource(R.string.layout_switch)) {
                    val list = stringResource(R.string.layout_list)
                    val boardWord = stringResource(R.string.layout_board)
                    // @feature:notes.notebook
                    val notebookWord = stringResource(R.string.layout_notebook)
                    Choice(
                        options = if (notebook != null) listOf("list", "board", "notebook") else listOf("list", "board"),
                        on = if (notebook == true) "notebook" else if (board) "board" else "list",
                        tag = "view-layout",
                        label = {
                            when (it) {
                                "board" -> boardWord
                                "notebook" -> notebookWord
                                else -> list
                            }
                        },
                    ) { onLayout(it) }
                }
            }
            // @feature:board.cards
            if (board) IconSwitch(stringResource(R.string.board_cards), LucidePaths.GalleryVertical, o.view.cards == true, "view-cards") { onView(o.view.copy(cards = it)) }
            Field(stringResource(R.string.view_sort)) {
                val sorts: @Composable (Modifier) -> Unit = { room ->
                    // @feature:views.sort-group
                    Pick(
                        stringResource(R.string.view_sort),
                        o.sortings,
                        o.sort,
                        "view-sort",
                        { sortLabel(it) },
                        ::sortIcon,
                        room,
                    ) { onView(o.view.copy(sort = it).pick(ViewConfig.SORT)) }
                }
                val order: @Composable () -> Unit = {
                    if (o.dirApplies) OrderButton(o) { onView(o.view.copy(dir = if (o.dir == "asc") "desc" else "asc").pick(ViewConfig.DIR)) }
                }
                // Large text: the direction goes under the sorting, which would be cut to a few letters beside it.
                if (LocalDensity.current.fontScale >= LARGE_FONT) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        sorts(Modifier.fillMaxWidth())
                        order()
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        sorts(Modifier.weight(1f))
                        order()
                    }
                }
            }
            if (o.groupings.isNotEmpty()) {
                Field(stringResource(R.string.view_group)) {
                    Pick(
                        stringResource(R.string.view_group),
                        o.groupings,
                        o.group,
                        "view-group",
                        { groupLabel(it) },
                        ::groupIcon,
                    ) { onView(o.view.copy(group = it).pick(ViewConfig.GROUP)) }
                }
            }
            if (overdue) {
                // @feature:views.options
                Field(stringResource(R.string.view_overdue)) {
                    Pick(
                        stringResource(R.string.view_overdue),
                        OVERDUE_PLACES,
                        o.view.overdue ?: OVERDUE_DEFAULT,
                        "view-overdue",
                        { overdueLabel(it) },
                        ::overdueIcon,
                    ) { onView(o.view.copy(overdue = it.takeIf { p -> p != OVERDUE_DEFAULT })) }
                }
            }
            MoreToggle(more) { more = !more }
            if (more) {
                Field(stringResource(R.string.view_title_lines)) {
                    val all = stringResource(R.string.view_title_lines_all)
                    Choice(
                        options = o.lineChoices.map { it.toString() },
                        on = o.lines.toString(),
                        tag = "view-title-lines",
                        label = { if (it == "0") all else it },
                    ) { onView(o.view.copy(lines = it.toInt())) }
                }
                if (!smart) IconSwitch(stringResource(R.string.view_description), LucidePaths.TextAlignStart, o.notes, "view-description") { onView(o.view.copy(notes = it)) }
                // (A smart view's board has no Completed column: its completed tasks are in its columns, Sk7dTdLv.)
                if (board && offersDone && !smart) {
                    // @feature:board.completed-column
                    Field(stringResource(R.string.board_done)) {
                        val column = stringResource(R.string.board_done_column)
                        val hidden = stringResource(R.string.board_done_hidden)
                        Choice(
                            options = listOf("column", "hidden"),
                            // Unset is the core's default, a last column (arrange.rs `DoneColumn`).
                            on = o.view.done ?: "column",
                            tag = "view-board-done",
                            label = { if (it == "hidden") hidden else column },
                        ) { onView(o.view.copy(done = it)) }
                    }
                }
                if (board) {
                    // @feature:board.cards
                    CardShows(o.view) { onView(o.view.toggled(it)) }
                    if (columnWidth != null && onColumnWidth != null) ColumnWidth(columnWidth, onColumnWidthDrag, onColumnWidth)
                }
            }
        }
        if (!smart) DefaultsLine(o, onReset, onUseForNew) else if (o.changed.isNotEmpty()) DefaultsLine(o, onReset, null)
    }
}

/** Today's Overdue places, as the web offers them; unset is under the routines ([OVERDUE_DEFAULT]). */
private val OVERDUE_PLACES = listOf("top", "default", "bottom")
private const val OVERDUE_DEFAULT = "default"

private fun overdueIcon(place: String): List<String> = when (place) {
    "top" -> LucidePaths.ArrowUpNarrowWide
    "bottom" -> LucidePaths.ArrowDownWideNarrow
    else -> LucidePaths.Rows2
}

@Composable
private fun overdueLabel(place: String): String = stringResource(
    when (place) {
        "top" -> R.string.view_overdue_top
        "bottom" -> R.string.view_overdue_bottom
        else -> R.string.view_overdue_default
    },
)

/** A board's columns, all as wide (the web's View options › Column width slider, xzcBUHPB). */
// @feature:board.column-width
@Composable
private fun ColumnWidth(width: Int, onDrag: (Int) -> Unit, onWidth: (Int) -> Unit) {
    val label = stringResource(R.string.board_column_width)
    // The value the drag is at, kept when it ends (a set from accessibility ends it at once, before the live value comes back).
    val shown by rememberUpdatedState(width)
    val at = remember { intArrayOf(0) }
    Field(stringResource(R.string.board_column_width_value, label, width)) {
        Slider(
            value = width.toFloat(),
            onValueChange = {
                at[0] = (it / COLUMN_WIDTH_STEP).roundToInt() * COLUMN_WIDTH_STEP
                onDrag(at[0])
            },
            onValueChangeFinished = {
                onWidth(at[0].takeIf { it > 0 } ?: shown)
                at[0] = 0
            },
            valueRange = MIN_COLUMN_WIDTH.toFloat()..MAX_COLUMN_WIDTH.toFloat(),
            modifier = Modifier.fillMaxWidth().testTag("view-column-width").semantics { contentDescription = label },
        )
    }
}

/** The slider's step, as the web's. */
private const val COLUMN_WIDTH_STEP = 8

/** A small label over its control (the web's `text-xs font-medium` in the muted colour). */
@Composable
private fun Field(label: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(label, labelStyle, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 2.dp))
        content()
    }
}

private val labelStyle: TextStyle = Type.xs.copy(fontWeight = FontWeights.fontMedium)

/**
 * One choice of many: a quiet field showing the choice (its icon, its name, ⌄) that opens a stock
 * Material 3 menu of them, the one picked ticked (the web's select).
 */
@Composable
private fun Pick(
    label: String,
    options: List<String>,
    value: String,
    tag: String,
    text: @Composable (String) -> String,
    icon: (String) -> List<String>,
    modifier: Modifier = Modifier,
    onPick: (String) -> Unit,
) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        PressBox(
            onClick = { open = true },
            modifier = Modifier.fillMaxWidth().height(FIELD_HEIGHT).semantics { contentDescription = label }.testTag(tag),
            shape = RoundedCornerShape(EnsydoTokens.radius.control),
            fill = c.fillQuiet,
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Ico(icon(value), c.mutedForeground, 16.dp)
                Txt(text(value), Type.row, c.foreground, Modifier.weight(1f))
                Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
            }
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            containerColor = c.popover,
            modifier = Modifier.testTag("$tag-menu"),
        ) {
            val colors = menuItemColors()
            for (v in options) {
                DropdownMenuItem(
                    text = { Text(text(v), maxLines = 1) },
                    leadingIcon = { Ico(icon(v), colors.leadingIconColor, 16.dp) },
                    trailingIcon = if (v == value) ({ Ico(LucidePaths.Check, c.foreground, 16.dp) }) else null,
                    onClick = {
                        open = false
                        if (v != value) onPick(v)
                    },
                    colors = colors,
                    modifier = Modifier.testTag("$tag-$v"),
                )
            }
        }
    }
}

/** The sorting's direction, worded for it, turned round by a tap. */
@Composable
private fun OrderButton(o: ListOptions, onClick: () -> Unit) {
    val c = LocalColors.current
    val asc = o.dir == "asc"
    val words = dirLabel(o.sort, asc)
    val label = stringResource(R.string.view_order) + ": " + words
    PressBox(
        onClick = onClick,
        modifier = Modifier.height(FIELD_HEIGHT).semantics { contentDescription = label }.testTag("view-order"),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = c.fillQuiet,
    ) {
        Row(Modifier.padding(horizontal = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(if (asc) LucidePaths.ArrowUpNarrowWide else LucidePaths.ArrowDownWideNarrow, c.foreground, 16.dp)
            Txt(words, Type.body, c.foreground)
        }
    }
}

/** More: folds out the rarer choices. */
@Composable
private fun MoreToggle(open: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onClick, modifier = Modifier.heightIn(min = 24.dp).testTag("view-more"), shape = RoundedCornerShape(EnsydoTokens.radius.row)) {
        Row(Modifier.padding(horizontal = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Txt(stringResource(R.string.more), labelStyle, c.mutedForeground)
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp, modifier = Modifier.rotate(if (open) 180f else 0f))
        }
    }
}

/**
 * What a board's tasks show below their title: a stock Material 3 filter chip each, on or off.
 */
// @feature:board.cards
@Composable
private fun CardShows(view: ViewConfig, onToggle: (String) -> Unit) {
    Field(stringResource(R.string.card_shows)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip(stringResource(R.string.card_date), view.shows("date"), "view-card-date", { onToggle("date") }) { ChipIcon(LucidePaths.Calendar, view.shows("date")) }
            Chip(stringResource(R.string.tags), view.shows("tags"), "view-card-tags", { onToggle("tags") }) { ChipIcon(LucidePaths.Tag, view.shows("tags")) }
            Chip(stringResource(R.string.card_people), view.shows("people"), "view-card-people", { onToggle("people") }) { ChipIcon(LucidePaths.User, view.shows("people")) }
            Chip(stringResource(R.string.card_counts), view.shows("counts"), "view-card-counts", { onToggle("counts") }) { ChipIcon(LucidePaths.ListChecks, view.shows("counts")) }
        }
    }
}

/** A choice that's on or off ([icon], [label]): a stock Material 3 switch. */
@Composable
private fun IconSwitch(label: String, icon: List<String>, on: Boolean, tag: String, onChange: (Boolean) -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = { onChange(!on) },
        modifier = Modifier.fillMaxWidth().height(FIELD_HEIGHT),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, c.mutedForeground, 16.dp)
            Txt(label, Type.row, c.foreground, Modifier.weight(1f))
            Switch(checked = on, onCheckedChange = onChange, modifier = Modifier.semantics { contentDescription = label }.testTag(tag))
        }
    }
}

/**
 * How the list stands against this device's defaults for lists: the same, or what changed (the
 * core's [ListOptions.changed], named) with Reset and Use for new lists.
 */
@Composable
private fun DefaultsLine(o: ListOptions, onReset: (ViewConfig?) -> Unit, onUseForNew: ((ViewConfig) -> Unit)?) {
    val c = LocalColors.current
    val names = o.changed.mapNotNull { changeLabel(it) }.joinToString(", ")
    val said: @Composable (Modifier) -> Unit = { room ->
        Txt(if (o.changed.isEmpty()) stringResource(R.string.view_same_defaults) else stringResource(R.string.view_changed, names), Type.xs, c.mutedForeground, room, maxLines = 3)
    }
    val buttons: @Composable () -> Unit = {
        LineButton(stringResource(R.string.view_reset), c.foreground, "view-reset") { onReset(o.reset) }
        if (onUseForNew != null) LineButton(stringResource(R.string.view_use_for_new), c.primaryText, "view-use-for-new") { onUseForNew(o.view) }
    }
    // Large text: the buttons go under what changed, one below the other where they don't fit beside.
    if (o.changed.isNotEmpty() && LocalDensity.current.fontScale >= LARGE_FONT) {
        Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp, bottom = 2.dp).testTag("view-defaults")) {
            said(Modifier)
            FlowRow(Modifier.offset(x = (-6).dp)) { buttons() }
        }
        return
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 36.dp).padding(start = 12.dp, end = 6.dp, bottom = 2.dp).testTag("view-defaults"),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        said(Modifier.weight(1f))
        if (o.changed.isNotEmpty()) buttons()
    }
}

@Composable
private fun LineButton(text: String, ink: Color, tag: String, onClick: () -> Unit) {
    PressBox(onClick = onClick, modifier = Modifier.heightIn(min = 36.dp).testTag(tag), shape = RoundedCornerShape(EnsydoTokens.radius.row)) {
        Txt(text, labelStyle, ink, Modifier.padding(horizontal = 6.dp))
    }
}

/** A field's and the order button's height on a phone (the web's in-place menu: 44 px). */
private val FIELD_HEIGHT = 44.dp

private fun sortIcon(s: String): List<String> = when (s) {
    "manual" -> LucidePaths.GripVertical
    "due" -> LucidePaths.CalendarClock
    "priority" -> LucidePaths.Flag
    "title" -> LucidePaths.ArrowDownAZ
    else -> LucidePaths.History
}

private fun groupIcon(g: String): List<String> = when (g) {
    "section" -> LucidePaths.Rows3
    "due" -> LucidePaths.Calendar
    "priority" -> LucidePaths.Flag
    "tag" -> LucidePaths.Tag
    "list" -> LucidePaths.FolderTree
    "changed" -> LucidePaths.History
    else -> LucidePaths.Minus
}

/** A part the core says changed, as the web names it in its last line; null for one it doesn't name. */
@Composable
private fun changeLabel(change: String): String? = when (change) {
    "sort" -> stringResource(R.string.view_sort)
    "group" -> stringResource(R.string.view_group)
    "titleLines" -> stringResource(R.string.view_title_lines)
    "description" -> stringResource(R.string.view_description)
    "boardDone" -> stringResource(R.string.board_done)
    "cards" -> stringResource(R.string.board_cards)
    "cardShows" -> stringResource(R.string.card_shows)
    "columnWidth" -> stringResource(R.string.board_column_width)
    else -> null
}

@Composable
internal fun sortLabel(s: String): String = stringResource(
    when (s) {
        "manual" -> R.string.sort_manual_short
        "due" -> R.string.sort_due
        "priority" -> R.string.sort_priority
        "title" -> R.string.sort_title
        else -> R.string.sort_changed
    },
)

@Composable
internal fun dirLabel(sort: String, asc: Boolean): String = stringResource(
    when (sort) {
        "due" -> if (asc) R.string.dir_due_asc else R.string.dir_due_desc
        "priority" -> if (asc) R.string.dir_priority_asc else R.string.dir_priority_desc
        "title" -> if (asc) R.string.dir_title_asc else R.string.dir_title_desc
        else -> if (asc) R.string.dir_changed_asc else R.string.dir_changed_desc
    },
)

@Composable
internal fun groupLabel(g: String): String = stringResource(
    when (g) {
        "section" -> R.string.group_section
        "none" -> R.string.group_none
        "due" -> R.string.group_due
        "priority" -> R.string.group_priority
        "list" -> R.string.group_list
        "changed" -> R.string.group_changed
        else -> R.string.group_tag
    },
)
