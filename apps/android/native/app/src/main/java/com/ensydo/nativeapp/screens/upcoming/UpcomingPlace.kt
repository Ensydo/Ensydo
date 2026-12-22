package com.ensydo.nativeapp.screens.upcoming

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarScreen
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Calendar
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.flow.StateFlow

/**
 * Upcoming with the new bottom bar (DevSwitches.BarTrial): its list, or the calendar in its place,
 * by a switch in the header of both; it opens as it was left ([UpcomingPartStore]).
 */
// @feature:views.upcoming @feature:calendar.views
@Composable
fun UpcomingPlace(
    parts: UpcomingPartStore,
    vm: UpcomingViewModel,
    calendar: CalendarViewModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onDropDay: ((id: String, day: Any) -> Unit)? = null,
    onAdd: (CalendarSpot) -> Unit = {},
    /** A tap on a day's ring, or on one of its routines, in the calendar. */
    onRoutine: (id: String, date: String, ring: Boolean) -> Unit,
) {
    LaunchedEffect(parts) { parts.load() }
    // Held here, so the list comes back from the calendar where it was.
    val listState = rememberLazyListState()
    // The day the calendar opens at: one tapped in the week strip that the list doesn't have.
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    val choose = { part: UpcomingPart ->
        day = null
        parts.choose(part)
    }
    val strip = remember(calendar, parts) {
        StripSource(
            weekOf = { from -> held(from, { calendar.holdDays(from, WEEK) }, { calendar.releaseDays(from, WEEK) }) },
            monthOf = { month -> held(month, { calendar.hold(month) }, { calendar.release(month) }) },
            onCalendar = {
                day = it
                parts.show(UpcomingPart.Calendar)
            },
        )
    }
    // Not read yet (a moment): neither, rather than the wrong one.
    when (parts.part.collectAsState().value) {
        null -> Box(Modifier.fillMaxSize().testTag(Route.Upcoming.tag))
        UpcomingPart.Tasks -> UpcomingScreen(vm, ui, onOpenTask, onCheck, onDropDay, listState, headerStart = { PartSwitch(UpcomingPart.Tasks, choose) }, strip = strip)
        UpcomingPart.Calendar -> Box(Modifier.fillMaxSize().testTag(Route.Upcoming.tag)) {
            CalendarScreen(calendar, onAdd, onOpenTask, headerStart = { PartSwitch(UpcomingPart.Calendar, choose) }, onRoutine = onRoutine, openAt = day)
            // A day opened from the list: Back goes back to it.
            BackHandler(enabled = day != null) {
                day = null
                parts.show(UpcomingPart.Tasks)
            }
        }
    }
}

/** The days of a week the core is asked for. */
private const val WEEK = 7

/** What [hold] gives while [key]'s caller is drawn; [release] after. */
@Composable
internal fun <T : Any> held(key: Any?, hold: () -> StateFlow<ScreenState<T>>, release: () -> Unit): ScreenState<T> {
    // Held from the effect, so a composition that's dropped before it's applied holds nothing.
    var state by remember(key) { mutableStateOf<StateFlow<ScreenState<T>>?>(null) }
    DisposableEffect(key) {
        state = hold()
        onDispose { release() }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** List | calendar: two tabs in the header left of search, the one that shows lighter on the quiet track. */
@Composable
internal fun PartSwitch(shown: UpcomingPart, onPick: (UpcomingPart) -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .padding(end = 8.dp)
            .background(c.muted, CircleShape)
            .padding(3.dp)
            .selectableGroup()
            .testTag("upcoming-parts"),
    ) {
        for (part in UpcomingPart.entries) {
            val on = part == shown
            val label = stringResource(if (part == UpcomingPart.Tasks) R.string.layout_list else R.string.tool_calendar)
            Box(
                Modifier
                    .size(43.dp, 34.dp)
                    .then(if (on) Modifier.background(c.segmentOn, CircleShape) else Modifier)
                    // (To the finger it's 48 dp high: Compose widens a smaller target.)
                    .selectable(selected = on, interactionSource = null, indication = null, role = Role.Tab) { if (!on) onPick(part) }
                    .semantics { contentDescription = label }
                    .testTag("upcoming-part-" + part.tag),
                contentAlignment = Alignment.Center,
            ) {
                Ico(if (part == UpcomingPart.Tasks) LucidePaths.List else LucidePaths.Calendar, if (on) c.foreground else c.mutedForeground, 21.dp)
            }
        }
    }
}
