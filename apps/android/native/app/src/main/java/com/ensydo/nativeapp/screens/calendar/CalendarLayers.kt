package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.ui.atLarge
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.RoutineIcon
import com.ensydo.nativeapp.screens.routines.routineInk
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.AreaMark
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.EyeOff
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.timeAgo

/** A group's title: Lists, Routines (the core's `habits`), Calendars. */
@Composable
private fun groupTitle(id: String): String = when (id) {
    "lists" -> stringResource(R.string.calendar_lists)
    "habits" -> stringResource(R.string.calendar_habits)
    "calendars" -> stringResource(R.string.calendar_calendars)
    else -> id
}

/** A row's name: the core's, else the shell's words (the Inbox, Deadlines, an area without one). */
@Composable
private fun rowName(r: LayerRow): String {
    val name = r.name
    return when {
        name == null -> when (val m = r.mark) {
            is LayerMark.Area -> stringResource(if (m.shared) R.string.area_shared_with_you else R.string.area_default)
            LayerMark.Deadlines -> stringResource(R.string.calendar_deadlines)
            is LayerMark.List -> stringResource(R.string.list_inbox)
            else -> stringResource(R.string.untitled)
        }
        name.isEmpty() -> stringResource(R.string.untitled)
        else -> name
    }
}

/**
 * What the calendar shows (the web's `CalendarLayers`), the second page of the calendar's menu:
 * lists with deadlines, routines and calendars (each with a heading and its eye where the core gives
 * one), each row a switch (a tap) with "Show only this" and the group's Show all / Hide all on a
 * long press, and on top the way back ([onBack]) and Show all, or Hide all while nothing's hidden.
 * What a tap changes is the core's: [onChange] sends it back as given. Without a [model] it's still
 * being read, or that [failed].
 */
// @feature:calendar.layers
@Composable
internal fun CalendarLayers(model: CalendarLayersModel?, onChange: (LayerChanges) -> Unit, modifier: Modifier = Modifier, onBack: () -> Unit = {}, failed: Boolean = false) {
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().testTag("calendar-layers-sheet")) {
        val all = model != null && model.hidden > 0
        val back = stringResource(R.string.action_back)
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            // (Its arrow over the rows' marks.)
            IconButton(onBack, Modifier.testTag("calendar-layers-back").semantics { contentDescription = back }) { Ico(LucidePaths.ArrowLeft, c.foreground, 20.dp) }
            Txt(stringResource(R.string.show_row_show), Type.rowMedium, c.foreground, Modifier.weight(1f).semantics { heading() })
            // A stock Material 3 text button (ui/Material.kt styles it from the web's tokens).
            if (model != null) TextButton({ onChange(if (all) model.showEverything else model.hideEverything) }, Modifier.testTag(if (all) "calendar-layers-show-all" else "calendar-layers-hide-all")) {
                Text(stringResource(if (all) R.string.show_status_show_all else R.string.show_status_hide_all))
            }
        }
        if (model == null) {
            Box(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = 10.dp), contentAlignment = Alignment.CenterStart) {
                if (failed) Txt(stringResource(R.string.crash_happened), Type.row, c.mutedForeground, maxLines = Int.MAX_VALUE)
                else CircularProgressIndicator(Modifier.size(16.dp).testTag("calendar-layers-loading"), color = c.mutedForeground, strokeWidth = 2.dp)
            }
            return@Column
        }
        for ((i, g) in model.groups.withIndex()) {
            if (i > 0) Spacer(Modifier.height(8.dp))
            if (g.heading) GroupHead(g, onChange)
            for (r in g.rows) key(r.key) { LayerRowItem(r, g, onChange) }
            if (g.id == "calendars") model.feeds?.let { FeedsLines(it) }
        }
    }
}

/** Under the calendars: when they were updated, and which couldn't be. */
@Composable
private fun FeedsLines(feeds: CalendarFeeds) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val updated = if (feeds.refreshing) stringResource(R.string.calendars_loading) else stringResource(R.string.calendars_updated, timeAgo(feeds.updatedAgo))
        Txt(updated, Type.meta, c.mutedForeground, Modifier.testTag("calendar-updated"), maxLines = Int.MAX_VALUE)
        if (feeds.failed.isNotEmpty()) {
            Txt(
                stringResource(R.string.calendars_failed, feeds.failed.joinToString(", ")),
                Type.meta,
                c.destructive,
                Modifier.testTag("calendar-update-failed"),
                maxLines = Int.MAX_VALUE,
            )
        }
    }
}

/** A group's heading: its title and, when the core gives one, its eye (open: Hide all; crossed out: Show all). */
@Composable
private fun GroupHead(g: LayerGroup, onChange: (LayerChanges) -> Unit) {
    val c = LocalColors.current
    val title = groupTitle(g.id)
    val label = stringResource(if (g.allHidden) R.string.calendar_show_all_in else R.string.calendar_hide_all_in, title)
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Txt(title, Type.label, c.mutedForeground, Modifier.weight(1f).semantics { heading() })
        val eye = g.eye
        if (eye != null) {
            // A stock Material 3 icon button (ui/Material.kt styles it from the web's tokens).
            IconButton(
                onClick = { onChange(eye) },
                modifier = Modifier.testTag("calendar-layers-eye-${g.id}").semantics { contentDescription = label },
            ) {
                Ico(if (g.allHidden) LucidePaths.EyeOff else LucidePaths.Eye, c.mutedForeground, 18.dp)
            }
        }
    }
}

/**
 * A row: its mark, its name and its eye, crossed out while hidden (the mark grey, the name quiet).
 * A tap shows or hides it (an area's heading: all its lists); a long press offers "Show only this"
 * and its group's Show all and Hide all.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LayerRowItem(r: LayerRow, g: LayerGroup, onChange: (LayerChanges) -> Unit) {
    val c = LocalColors.current
    var menu by remember { mutableStateOf(false) }
    val only = r.only
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(EnsydoTokens.radius.control))
                .combinedClickable(
                    interactionSource = null,
                    indication = FocusRing,
                    role = Role.Switch,
                    onLongClickLabel = if (only != null) stringResource(R.string.show_row_only) else null,
                    onLongClick = if (only != null) ({ menu = true }) else null,
                    onClick = { onChange(r.toggle) },
                )
                .semantics { toggleableState = ToggleableState(r.shown) }
                .padding(start = if (r.nested) 22.dp else 10.dp, end = 15.dp)
                .testTag("calendar-layer-${r.key}"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (r.mark !is LayerMark.Area || r.mark.glyph != null) {
                Box(Modifier.size(20.dp).alpha(if (r.shown) 1f else 0.4f), contentAlignment = Alignment.Center) {
                    Mark(r.mark, if (r.shown) null else c.mutedForeground)
                }
            }
            val ink = if (r.shown) c.foreground else c.mutedForeground
            Txt(rowName(r), if (r.mark is LayerMark.Area) Type.rowMedium else Type.row, ink, Modifier.weight(1f).padding(vertical = 2.dp), maxLines = atLarge())
            Ico(if (r.shown) LucidePaths.Eye else LucidePaths.EyeOff, ink, 18.dp)
        }
        if (only != null) {
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = c.popover) {
                val title = groupTitle(g.id)
                for ((label, changes, tag) in listOf(
                    Triple(stringResource(R.string.show_row_only), only, "calendar-layer-only"),
                    Triple(stringResource(R.string.calendar_show_all_in, title), g.showAll, "calendar-layer-show-all"),
                    Triple(stringResource(R.string.calendar_hide_all_in, title), g.hideAll, "calendar-layer-hide-all"),
                )) {
                    DropdownMenuItem(
                        text = { Txt(label, Type.row, c.foreground) },
                        onClick = {
                            menu = false
                            onChange(changes)
                        },
                        modifier = Modifier.testTag(tag),
                    )
                }
            }
        }
    }
}

/** A row's mark: a list's icon as Browse draws it, the deadlines' hourglass, a routine's icon, a calendar's colour; [grey] while hidden. */
@Composable
private fun Mark(mark: LayerMark, grey: Color?) {
    val c = LocalColors.current
    when (mark) {
        is LayerMark.List -> ListMark(mark.inbox, mark.color, mark.glyph, 20.dp, mono = grey)
        LayerMark.Deadlines -> Ico(LucidePaths.Hourglass, grey ?: c.destructive, 20.dp)
        is LayerMark.Routine -> RoutineIcon(mark.icon, grey ?: c.routineInk(mark.color).icon, 20.dp)
        is LayerMark.Calendar ->
            Box(Modifier.size(10.dp).background(grey ?: eventLook(c, mark.color, false).fill, RoundedCornerShape(EnsydoTokens.radius.swatch)))
        // An area's icon as Tasks heads it: on a square in its colour, a legacy heading as a list's.
        is LayerMark.Area -> mark.glyph?.let {
            if (mark.legacy) ListMark(false, mark.color, it, 20.dp, mono = grey) else AreaMark(mark.color, it, 20.dp)
        }
    }
}
