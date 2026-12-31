package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.ui.WordsAndActions
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.AreaMark
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.EyeOff
import com.ensydo.nativeapp.ui.lucide.Focus
import com.ensydo.nativeapp.ui.lucide.Lock
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.UserRoundGroup
import com.ensydo.nativeapp.ui.lucide.UsersRound

/** A row's name: the core's, else the shell's words for its mark. */
@Composable
private fun rowName(r: RoutineLayerRow): String {
    val name = r.name
    return when {
        name == null -> when (val m = r.mark) {
            is RoutineLayerMark.Kind -> kindLabel(m.kind)
            RoutineLayerMark.NoCategory -> stringResource(R.string.routines_no_category)
            RoutineLayerMark.SharedWithMe -> stringResource(R.string.routines_shared_with_me)
            RoutineLayerMark.Mine -> stringResource(R.string.habit_only_me)
            RoutineLayerMark.People -> stringResource(R.string.routines_shared_with_people)
            is RoutineLayerMark.Area -> stringResource(if (m.shared) R.string.area_shared_with_you else R.string.area_default)
            else -> stringResource(R.string.untitled)
        }
        name.isEmpty() -> stringResource(R.string.untitled)
        else -> name
    }
}

/**
 * Which routines the Routines page shows (the web's `HabitShowTree` in its phone Layers sheet,
 * `HabitsLayers.svelte`): Relevant today and a switch per kind, then the user's categories, then
 * the places (Only me, the areas' lists, Shared with people), each row a switch with its solo at
 * its end; a long press has Hide or Show, Show only this and Show all. At the foot how many are
 * hidden with Show all, and Hide all. What a tap changes is the core's: [onToggle] and [onSolo]
 * hand on a row's, [onAct] Show only this, Show all and Hide all.
 */
// @feature:habits.sidebar
@Composable
internal fun RoutineLayers(
    model: RoutineLayersModel,
    onAct: (LayerAct) -> Unit,
    onTodayOnly: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    onToggle: (RoutineLayerRow) -> Unit = { onAct(it.toggle) },
    onSolo: (RoutineLayerRow) -> Unit = { onAct(it.soloTap) },
    /** The areas' headings folded away (their keys), on this device. */
    folded: Set<String> = emptySet(),
    /** An area heading's chevron: folds it away or opens it; null: none. */
    onFold: ((String) -> Unit)? = null,
    /** In a sheet (its head says the title): the rows lie in groups. */
    sheet: Boolean = false,
) {
    val taps = RowTaps(onToggle, onSolo, onAct, onFold)
    val c = LocalColors.current
    // Every row's icon starts here: a sheet's groups have their own margin.
    val start = if (sheet) 16.dp else 20.dp
    val showAll = model.showAll.takeIf { model.hidden > 0 }
    Column(modifier.fillMaxWidth().testTag("habits-layers-content")) {
        if (!sheet) Txt(stringResource(R.string.habits_shown_title), Type.sheetTitle, c.foreground, Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
        // Quick filters: only what matters today, and each kind.
        val today = stringResource(R.string.routines_today_only)
        Group(sheet) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = start, end = 16.dp).testTag("routine-layers-today"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Ico(LucidePaths.CalendarCheck, c.mutedForeground, 20.dp)
            Txt(today, Type.row, c.foreground, Modifier.weight(1f))
            Switch(
                checked = model.todayOnly,
                onCheckedChange = onTodayOnly,
                modifier = Modifier.semantics { contentDescription = today }.testTag("routine-layers-today-switch"),
            )
        }
        for (r in model.kinds) key(r.key) { LayerRowItem(r, showAll, taps, start) }
        }
        if (model.categories.isNotEmpty()) {
            if (model.titled) Title(stringResource(R.string.routines_group_categories))
            else if (sheet) Spacer(Modifier.height(10.dp))
            Group(sheet) { for (r in model.categories) key(r.key) { LayerRowItem(r, showAll, taps, start) } }
        }
        if (model.titled) Title(stringResource(R.string.routines_group_lists))
        else if (sheet && model.lists.isNotEmpty()) Spacer(Modifier.height(10.dp))
        Group(sheet && model.lists.isNotEmpty()) {
        for (r in model.lists) {
            // A folded area's lists go with it (the web's `isFolded`).
            if (r.under != null && r.under in folded) continue
            key(r.key) { LayerRowItem(r, showAll, taps, start, folded = r.key in folded) }
        }
        }
        // How many are hidden with Show all, and Hide all (the web's ShowStatus).
        WordsAndActions(
            if (model.hidden > 0) stringResource(R.string.show_row_hidden, model.hidden) else "",
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 4.dp).testTag("routine-layers-status"),
        ) {
            // Stock Material 3 text buttons (ui/Material.kt styles them from the web's tokens).
            if (showAll != null) {
                TextButton({ onAct(showAll) }, Modifier.testTag("routine-layers-show-all")) {
                    Text(stringResource(R.string.show_status_show_all))
                }
            }
            TextButton({ onAct(model.hideAll) }, Modifier.testTag("routine-layers-hide-all")) {
                Text(stringResource(R.string.show_status_hide_all), color = c.mutedForeground)
            }
        }
    }
}

/** What a row's taps do: its switch, its solo, and a whole act (Show only this, Show all). */
@androidx.compose.runtime.Immutable
private class RowTaps(val toggle: (RoutineLayerRow) -> Unit, val solo: (RoutineLayerRow) -> Unit, val act: (LayerAct) -> Unit, val fold: ((String) -> Unit)? = null)

/** Rows that belong together: in a [sheet] on one surface. */
@Composable
private fun Group(sheet: Boolean, rows: @Composable ColumnScope.() -> Unit) {
    if (!sheet) return Column(content = rows)
    val shape = joinedShape(0, 1)
    Column(Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(shape).background(LocalColors.current.item).padding(vertical = 4.dp), content = rows)
}

@Composable
private fun Title(text: String) {
    val c = LocalColors.current
    Txt(text, Type.label, c.mutedForeground, Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 4.dp))
}

/**
 * A switch: its mark, its name and, while hidden, a crossed-out eye (the mark grey, the name
 * quiet), then its solo (on: tinted). A tap shows or hides it (an area's heading: all its lists);
 * a long press offers Hide or Show, Show only this and Show all.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LayerRowItem(r: RoutineLayerRow, showAll: LayerAct?, taps: RowTaps, start: Dp, folded: Boolean = false) {
    val c = LocalColors.current
    var menu by remember { mutableStateOf(false) }
    val name = rowName(r)
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .padding(start = if (r.nested) start + 12.dp else start, end = 8.dp)
                .testTag("routine-layer-${r.key}"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 44.dp)
                    .combinedClickable(
                        interactionSource = null,
                        indication = FocusRing,
                        role = Role.Switch,
                        onLongClickLabel = stringResource(R.string.show_row_only),
                        onLongClick = { menu = true },
                        onClick = { taps.toggle(r) },
                    )
                    .semantics { toggleableState = ToggleableState(r.shown) }
                    .testTag("routine-layer-switch"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(20.dp).alpha(if (r.shown) 1f else 0.4f), contentAlignment = Alignment.Center) {
                    Mark(r.mark, if (r.shown) null else c.mutedForeground)
                }
                val ink = if (r.shown) c.foreground else c.mutedForeground.copy(alpha = 0.7f)
                Txt(name, if (r.heading) Type.rowMedium else Type.row, ink, Modifier.weight(1f))
                if (!r.shown) Ico(LucidePaths.EyeOff, c.mutedForeground.copy(alpha = 0.7f), 18.dp)
            }
            // Solo, as a mixer's: faint until on (the web's touch look). A stock icon button.
            val solo = stringResource(R.string.show_row_solo, name)
            IconButton(
                onClick = { taps.solo(r) },
                modifier = Modifier
                    .size(40.dp)
                    .semantics {
                        contentDescription = solo
                        selected = r.soloed
                    }
                    .testTag("routine-layer-solo"),
            ) {
                Box(
                    Modifier
                        .size(32.dp)
                        .then(if (r.soloed) Modifier.background(c.primary.copy(alpha = 0.12f), RoundedCornerShape(EnsydoTokens.radius.control)) else Modifier),
                    contentAlignment = Alignment.Center,
                ) {
                    Ico(LucidePaths.Focus, if (r.soloed) c.primaryText else c.mutedForeground.copy(alpha = 0.5f), 18.dp, stroke = if (r.soloed) 2.6f else 2f)
                }
            }
            // An area's heading folds its lists away (the web's ShowRow `onfold`): a stock icon button.
            val fold = taps.fold
            if (r.heading && fold != null) {
                // Says what a tap does (not the row's switch's Show or hide).
                val label = stringResource(if (folded) R.string.routine_layer_unfold else R.string.routine_layer_fold, name)
                IconButton(
                    onClick = { fold(r.key) },
                    modifier = Modifier
                        .size(40.dp)
                        .semantics {
                            contentDescription = label
                            if (folded) expand { fold(r.key); true } else collapse { fold(r.key); true }
                        }
                        .testTag("routine-layer-fold"),
                ) {
                    Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp, modifier = Modifier.rotate(if (folded) 0f else 90f))
                }
            }
        }
        EnsydoMenu(menu, { menu = false }) {
            EnsydoMenuItem(stringResource(if (r.shown) R.string.show_row_hide else R.string.show_row_show), "routine-layer-toggle") { taps.toggle(r) }
            r.only?.let { EnsydoMenuItem(stringResource(R.string.show_row_only), "routine-layer-only") { taps.act(it) } }
            showAll?.let { EnsydoMenuItem(stringResource(R.string.calendar_show_all), "routine-layer-show-all") { taps.act(it) } }
        }
    }
}

/** A row's mark: a kind's icon in its colour, a category's or a place's icon, a list's as Browse draws it; [grey] while hidden. */
@Composable
private fun Mark(mark: RoutineLayerMark, grey: Color?) {
    val c = LocalColors.current
    val quiet = grey ?: c.mutedForeground
    when (mark) {
        is RoutineLayerMark.Kind -> Ico(kindIcon(mark.kind), grey ?: c.kindColor(mark.kind), 20.dp)
        RoutineLayerMark.Category, RoutineLayerMark.NoCategory -> Ico(LucidePaths.Rows3, quiet, 20.dp)
        RoutineLayerMark.SharedWithMe -> Ico(LucidePaths.UserRoundGroup, quiet, 20.dp)
        RoutineLayerMark.Mine -> Ico(LucidePaths.Lock, quiet, 20.dp)
        RoutineLayerMark.People -> Ico(LucidePaths.UsersRound, quiet, 20.dp)
        is RoutineLayerMark.List -> ListMark(false, mark.color, mark.glyph, 20.dp, mono = grey)
        // An area's icon as Tasks heads it: on a square in its colour, a legacy heading as a
        // list's; Shared with you and the areas without one as the web's (Users, Layers).
        is RoutineLayerMark.Area -> when {
            mark.glyph != null && mark.legacy -> ListMark(false, mark.color, mark.glyph, 20.dp, mono = grey)
            mark.glyph != null -> AreaMark(mark.color, mark.glyph, 20.dp)
            mark.shared -> Ico(LucidePaths.Users, quiet, 20.dp)
            else -> Ico(LucidePaths.Layers, quiet, 20.dp)
        }
    }
}
