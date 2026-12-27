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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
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
    // Where large text or a narrow screen would cut their lines, one above the other.
    if (LocalConfiguration.current.screenWidthDp / LocalDensity.current.fontScale < SIDE_BY_SIDE) {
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
    BrowseTile(ui, "tool:calendar", stringResource(R.string.tool_calendar), LucidePaths.CalendarDays, calendarLine(tiles), calendar, "browse-calendar", modifier, tiles?.next?.let { ", ${clock(it.start)}" }, onOpenCalendar)

/** "1 of 3 today"; without a routine, that it's where the first one starts. */
@Composable
private fun routinesLine(t: BrowseTiles?): String = when {
    t == null -> ""
    t.routines == 0 -> stringResource(R.string.tile_routines_first)
    t.due == 0 -> stringResource(R.string.routines_none_due)
    t.done >= t.due -> stringResource(R.string.tile_routines_all_done)
    else -> stringResource(R.string.tile_routines_done, t.done, t.due)
}

/** "Lunch" (its time follows, [BrowseTile]'s `after`); else that nothing more comes today; without a calendar nothing. */
@Composable
private fun calendarLine(t: BrowseTiles?): String? {
    val next = t?.next
    return when {
        t == null -> ""
        next != null -> next.title.ifEmpty { stringResource(R.string.untitled) }
        t.calendars -> stringResource(R.string.tile_calendar_none_left)
        else -> null
    }
}

/** One tile: its icon, beside it its name and a line under that; picked, lit and current as a [BrowseRow]. */
@Composable
private fun BrowseTile(
    ui: Chrome,
    key: String,
    name: String,
    icon: List<String>,
    /** Empty keeps its room until the core has answered, so nothing moves then; null: only the name, in the middle. */
    line: String?,
    current: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    /** The line's end, which a long [line] never pushes out. */
    after: String? = null,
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
        modifier = modifier.heightIn(min = 54.dp).pickable(ui.picks, key).testTag(tag).guideAnchor(tag).semantics { selected = current },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = when {
            lit -> c.foreground
            current -> c.sidebarAccent
            else -> c.tileFill
        },
        pressed = if (lit) c.foreground else c.accent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, if (lit) c.background else c.foreground, 22.dp)
            Spacer(Modifier.width(10.dp))
            Column {
                Txt(name, Type.rowMedium, if (lit) c.background else c.foreground)
                val ink = if (lit) c.background else c.mutedForeground
                if (line != null) Row {
                    Txt(line, Type.meta, ink, Modifier.weight(1f, fill = false).testTag("$tag-line"))
                    if (after != null) Txt(after, Type.meta, ink)
                }
            }
        }
    }
}

/** The least width (dp, at the usual text size) for the two tiles side by side. */
private const val SIDE_BY_SIDE = 320f

/** The ground of Browse's tiles and, over them, its search field: on the dark sheet a step lighter than the field's grey, which all but vanishes there. */
internal val EnsydoColors.tileFill: Color get() = if (dark) fillQuiet else muted
