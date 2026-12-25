package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.ui.readOn
import com.ensydo.nativeapp.ui.Ok
import com.ensydo.nativeapp.ui.LocalFilterGround
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.CalendarScreen
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.screens.calendar.ViewSwitcher
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.fitWords
import kotlinx.coroutines.flow.StateFlow

/**
 * Upcoming with the new bottom bar (DevSwitches.BarTrial): its list, or the calendar in its place,
 * by a switch under the header of both ([ViewSwitch]); it opens as it was left ([UpcomingPartStore]).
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
    /** A card let go in another column of the view's board: the core's batch `dropColumn`. */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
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
    val open = { view: CalendarRange ->
        calendar.choose(view)
        choose(UpcomingPart.Calendar)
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
        UpcomingPart.Tasks -> UpcomingScreen(vm, ui, onOpenTask, onCheck, onDropDay, listState, switcher = { ViewSwitch(null) { if (it != null) open(it) } }, strip = strip, onDropColumn = onDropColumn)
        UpcomingPart.Calendar -> Box(Modifier.fillMaxSize().testTag(Route.Upcoming.tag)) {
            val switcher = remember(calendar, parts) {
                ViewSwitcher(VIEWS) { shown, onPick ->
                    // (Day is one opened from the month: the month's tab, which goes back to it.)
                    ViewSwitch(shown.takeIf { it in VIEWS } ?: CalendarRange.Month) { view ->
                        when (view) {
                            null -> choose(UpcomingPart.Tasks)
                            shown -> Unit
                            else -> {
                                choose(UpcomingPart.Calendar)
                                onPick(view)
                            }
                        }
                    }
                }
            }
            CalendarScreen(calendar, onAdd, onOpenTask, switcher = switcher, onRoutine = onRoutine, openAt = day, keys = ui.keys, onPlanBar = { ui.barOverPlus = it })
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

/** The calendar's views the switch offers beside the list. */
private val VIEWS = listOf(CalendarRange.ThreeDays, CalendarRange.Week, CalendarRange.Month)

/**
 * List | 3 days | Week | Month under the header, the page's width, the one that shows lighter on
 * the quiet track; null is the list. Names too wide for their part (large text) get smaller together.
 */
// @feature:calendar.views
@Composable
internal fun ViewSwitch(shown: CalendarRange?, onPick: (CalendarRange?) -> Unit) {
    val c = LocalColors.current
    val t = LocalFilterGround.current
    val track = if (t == null) c.muted else remember(t) { Ok.mix(t.ink, t.surface, TRACK_INK) }
    val quiet = if (t == null) c.mutedForeground else remember(t) { t.quiet.readOn(track, t.ink) }
    val views = listOf(null) + VIEWS
    val names = views.map { stringResource(it?.label ?: R.string.layout_list) }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = if (t == null) 0.dp else 6.dp, bottom = 8.dp)) {
        val (style) = fitWords(names, Type.bodyMedium, (maxWidth - TRACK_PAD * 2) / views.size)
        Row(
            Modifier.fillMaxWidth().background(track, CircleShape).padding(TRACK_PAD).selectableGroup().testTag("upcoming-parts"),
        ) {
            views.forEachIndexed { i, view ->
                val on = view == shown
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 34.dp)
                        .then(if (on) Modifier.background(t?.button ?: c.segmentOn, CircleShape) else Modifier)
                        // (To the finger it's 48 dp high: Compose widens a smaller target.)
                        .selectable(selected = on, interactionSource = null, indication = null, role = Role.Tab) { onPick(view) }
                        .testTag("upcoming-part-" + (view?.tag ?: "list")),
                    contentAlignment = Alignment.Center,
                ) {
                    Txt(names[i], style, if (!on) quiet else t?.ink ?: c.foreground)
                }
            }
        }
    }
}

/** How much of a header's ink its track there has. */
private const val TRACK_INK = 0.08f

/** Round the switch's parts. */
private val TRACK_PAD = 4.dp
