package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.tips.Tips
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.screens.calendar.clock
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Repeat

/**
 * Routines and Calendar as two tiles side by side, each with a line of what's in it today
 * ([DevSwitches.BarTrial]; j8hF0ROI): Browse says why to go there.
 */
// @feature:habits.page @feature:calendar.views
internal val tilesRow: BrowseRows = {
    // From 1.5 times the text size on, one above the other.
    if (LocalDensity.current.fontScale >= 1.5f) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            RoutinesTile(Modifier.fillMaxWidth())
            CalendarTile(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RoutinesTile(Modifier.weight(1f).fillMaxHeight())
            CalendarTile(Modifier.weight(1f).fillMaxHeight())
        }
    }
}

@Composable
private fun BrowseRowsScope.RoutinesTile(modifier: Modifier) =
    BrowseTile(ui, "tool:routines", stringResource(R.string.view_habits), LucidePaths.Repeat, routinesLine(tiles), routinesOpen, "browse-routines", modifier) { onOpenPlace(Place.Routines) }

@Composable
private fun BrowseRowsScope.CalendarTile(modifier: Modifier) =
    BrowseTile(ui, "tool:calendar", stringResource(R.string.tool_calendar), LucidePaths.CalendarDays, calendarLine(tiles), calendar, "browse-calendar", modifier, onOpenCalendar)

/** "1 of 3 done today"; without a routine, that it's where the first one starts. */
@Composable
private fun routinesLine(t: BrowseTiles?): String = when {
    t == null -> ""
    t.routines == 0 -> stringResource(R.string.tile_routines_first)
    t.due == 0 -> stringResource(R.string.routines_none_due)
    t.done >= t.due -> stringResource(R.string.tile_routines_all_done)
    else -> stringResource(R.string.tile_routines_done, t.done, t.due)
}

/** "Next: Lunch, 12:00"; else that nothing more comes today; without a calendar nothing. */
@Composable
private fun calendarLine(t: BrowseTiles?): String {
    val next = t?.next
    return when {
        t == null -> ""
        next != null -> stringResource(R.string.tile_calendar_next, next.title.ifEmpty { stringResource(R.string.untitled) }, clock(next.start))
        t.calendars -> stringResource(R.string.tile_calendar_none_left)
        else -> ""
    }
}

/** One tile: its icon, its name and a line under it; picked, lit and current as a [BrowseRow]. */
@Composable
private fun BrowseTile(
    ui: Chrome,
    key: String,
    name: String,
    icon: List<String>,
    line: String,
    current: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val lit = ui.picks.lit == key
    PressBox(
        // Tapped open, then a row tapped: the slow way of the bar's slide (tips).
        onClick = {
            Tips.slow("bar-slide")
            onClick()
        },
        modifier = modifier.heightIn(min = 86.dp).pickable(ui.picks, key).testTag(tag).guideAnchor(tag).semantics { selected = current },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = when {
            lit -> c.foreground
            current -> c.sidebarAccent
            else -> c.tileFill
        },
        pressed = if (lit) c.foreground else c.accent,
        contentAlignment = Alignment.TopStart,
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Ico(icon, if (lit) c.background else c.foreground, 24.dp)
            Spacer(Modifier.height(5.dp))
            Txt(name, Type.rowMedium, if (lit) c.background else c.foreground)
            // (Its room is kept until the core has answered, so the sheet doesn't grow then.)
            Txt(line, Type.meta, if (lit) c.background else c.mutedForeground, Modifier.testTag("$tag-line"))
        }
    }
}

/** The ground of Browse's tiles and, over them, its search field: on the dark sheet a step lighter than the field's grey, which all but vanishes there. */
internal val EnsydoColors.tileFill: Color get() = if (dark) fillQuiet else muted
