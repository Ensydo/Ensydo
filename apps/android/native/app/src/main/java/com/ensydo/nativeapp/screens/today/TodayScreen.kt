package com.ensydo.nativeapp.screens.today

import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.rememberRoutineFaces
import com.ensydo.nativeapp.screens.routines.Taps
import com.ensydo.nativeapp.screens.routines.routineBlock
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.Video
import com.ensydo.nativeapp.ui.LocalRowDensity
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventSheet
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.calendar.clock
import com.ensydo.nativeapp.screens.routines.dayLabel
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.produceState
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

/**
 * Today, from its view model: the screen's state in, taps out. The routines due today check in on
 * Today's day and open their details over it, through [routines] ([RoutineLayer]).
 */
@Composable
fun TodayScreen(
    vm: TodayViewModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routines: RoutineLayerViewModel? = null,
    local: Boolean = false,
) {
    val state by vm.state.collectAsState()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val folded by vm.routinesFolded.collectAsState()
    val today = (state as? ScreenState.Ready)?.model?.date.orEmpty()
    val taps = remember(routines, today, ui) {
        if (routines == null) {
            RoutineTaps()
        } else {
            RoutineTaps(
                check = { r -> if (today.isNotEmpty()) routines.checkin(r.id, today, Taps.ring()) },
                open = { open = it },
                join = { routines.join(it) },
                // + makes one of the user's own (`ListHabits.svelte` without a list).
                add = { ui.openRoutineEditor(RoutineEditing.New()) },
                screens = routines.screens,
            )
        }
    }
    // The "now" line between the day's events moves with the clock, once a minute (the web's).
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(MINUTE_MS - System.currentTimeMillis() % MINUTE_MS)
            value = System.currentTimeMillis()
        }
    }
    var openEvent by rememberSaveable { mutableStateOf<String?>(null) }
    Box(Modifier.fillMaxSize()) {
        TodayContent(
            state,
            ui,
            rememberLazyListState(),
            onOpenTask,
            onCheck,
            taps,
            folded,
            vm::toggleRoutines,
            now = now,
            onOpenEvent = { openEvent = it },
        )
        if (routines != null) RoutineLayer(routines, ui, open, { open = it }, local)
    }
    EventSheet(openEvent, { key -> heldEvent(vm, key) }, onDismiss = { openEvent = null })
}

/** Event [key]'s details while its sheet is open. */
@Composable
private fun heldEvent(vm: TodayViewModel, key: String): ScreenState<CalendarEventModel> {
    var state by remember(key) { mutableStateOf<StateFlow<ScreenState<CalendarEventModel>>?>(null) }
    DisposableEffect(key) {
        state = vm.holdEvent(key)
        onDispose { vm.releaseEvent(key) }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

private const val MINUTE_MS = 60_000L

/**
 * Today's page for a state: stateless, so previews and the screenshot test draw it from a fixed
 * model. The day's calendar events come first, under Schedule (the web's `ScheduleBlock`), then
 * the routines due today, then each section is a heading and its rows; a row is the list's
 * [TaskRowView]. [now] places the "now" line between the events.
 */
@Composable
fun TodayContent(
    state: ScreenState<TodayModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routineTaps: RoutineTaps = RoutineTaps(),
    routinesFolded: Boolean = false,
    onFoldRoutines: () -> Unit = {},
    now: Long = System.currentTimeMillis(),
    onOpenEvent: (String) -> Unit = {},
) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500)
    // Who checked in to today's routines: each list's people, watched once per list.
    val faces = rememberRoutineFaces((state as? ScreenState.Ready)?.model?.routines.orEmpty(), routineTaps.screens)
    Page(head, ui, listState, Modifier.testTag(Route.Today.tag)) {
        when (state) {
            // Nothing until the core's first model: no spinner for the few ms it takes.
            ScreenState.Loading, ScreenState.Missing, ScreenState.Failed -> Unit
            is ScreenState.Ready -> {
                schedule(state.model.events, now, onOpenEvent)
                today(state.model, ui, onOpenTask, onCheck, routineTaps, faces, routinesFolded, onFoldRoutines)
            }
        }
    }
}

private fun LazyListScope.today(
    model: TodayModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routineTaps: RoutineTaps,
    faces: RoutineFaces,
    routinesFolded: Boolean,
    onFoldRoutines: () -> Unit,
) {
    // @feature:habits.today-strip
    routineBlock("routines", model.routines, routinesFolded, routineTaps, faces) {
        RoutinesHead(model.routines.size, routinesFolded, onFoldRoutines, routineTaps.add)
    }
    if (model.empty) item(key = "empty") { EmptyState(stringResource(R.string.view_today), stringResource(R.string.empty_today)) }
    for (group in model.groups) {
        item(key = "head:" + group.key, contentType = "head") { SectionHead(group) }
        items(group.rows, key = { group.key + "/" + it.id }, contentType = { "task" }) { t ->
            SwipeRow(
                task = t,
                ui = ui,
                onCheck = onCheck,
                modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = null),
            ) {
                TaskRowView(task = t, ui = ui, onOpen = { onOpenTask(t) }, onCheck = onCheck)
            }
        }
    }
}

@Composable
private fun SectionHead(group: TodayGroup) {
    val title = when (group.section) {
        TodaySection.Pinned -> stringResource(R.string.group_pinned)
        TodaySection.Overdue -> stringResource(R.string.overdue)
        TodaySection.List -> group.name.orEmpty()
        TodaySection.Evening -> stringResource(R.string.this_evening)
        TodaySection.Done -> stringResource(R.string.view_completed)
    }
    TodayHeading(title, "section-" + group.key)
}

/**
 * A heading of Today (the web's: the routines' the same as the tasks' groups below it): its
 * [title]; with a [count], how many and a chevron while [folded]; [onTap] (folding it) and an [end]
 * (the routines' +).
 */
@Composable
private fun TodayHeading(
    title: String,
    tag: String,
    count: Int? = null,
    folded: Boolean = false,
    onTap: (() -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onTap != null) Modifier.tap(onClick = onTap) else Modifier)
            // An end's 36 dp target takes the room above and below the words.
            .padding(start = 20.dp, end = if (end != null) 12.dp else 20.dp, top = if (end != null) 6.dp else 16.dp, bottom = if (end != null) 0.dp else 4.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(title, Type.rowSemibold, c.mutedForeground)
        if (count != null) {
            Spacer(Modifier.width(6.dp))
            Txt(count.toString(), Type.xs, c.subtleForeground)
        }
        if (folded) {
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp)
        }
        if (end != null) {
            Spacer(Modifier.weight(1f))
            end()
        }
    }
}

/** The routines' heading: "Routines", how many, folded by a tap, + for a new one of the user's own. */
@Composable
private fun RoutinesHead(count: Int, folded: Boolean, onFold: () -> Unit, add: (() -> Unit)?) {
    val c = LocalColors.current
    val label = stringResource(R.string.habit_new)
    TodayHeading(
        stringResource(R.string.list_habits),
        "habits-heading",
        count,
        folded,
        onFold,
        end = add?.let { a -> { HeadingIconButton(LucidePaths.Plus, label, "list-habits-add", c.mutedForeground, a) } },
    )
}

/**
 * The day's events (the web's `ScheduleBlock` for one day): a Schedule heading, those over the
 * whole day, then the day's rows with the "now" line before the first that starts after [now].
 */
// @feature:calendars.events-in-today
private fun LazyListScope.schedule(events: TodayEvents, now: Long, onOpen: (String) -> Unit) {
    if (events.count == 0) return
    item(key = "head:schedule", contentType = "head") { TodayHeading(stringResource(R.string.schedule), "section-schedule") }
    items(events.chips, key = { "event:" + it.key }, contentType = { "event" }) { EventRowView(it, onOpen) }
    events.rows.forEachIndexed { i, e ->
        // Now, between the events before and after it (the core leaves this line to the shell).
        if (e.startMs > now && (i == 0 || events.rows[i - 1].startMs <= now)) {
            item(key = "now", contentType = "now") { NowLine() }
        }
        item(key = "event:" + e.key, contentType = "event") { EventRowView(e, onOpen) }
    }
}

/** "09:00–10:00", "until 11:00", "all day", "until Tuesday" (the web's `eventTime`), from what the core worked out. */
@Composable
private fun scheduleTime(t: EventTime): String = when (t) {
    EventTime.AllDay -> stringResource(R.string.schedule_all_day)
    is EventTime.Until -> stringResource(R.string.schedule_until, dayLabel(t.day, t.days, t.thisYear))
    is EventTime.UntilTime -> stringResource(R.string.schedule_until, clock(t.end))
    is EventTime.Between -> "${clock(t.start)}–${clock(t.end)}"
    is EventTime.At -> clock(t.start)
    is EventTime.From -> "${clock(t.start)}–"
}

/**
 * An event's row, like a task's: its calendar's dot where the checkbox would be (hollow when it's
 * marked free), the title, a camera for a call, the time at its end; past ones faint and struck
 * through. A tap opens its details.
 */
// @feature:calendars.events-in-today
@Composable
private fun EventRowView(e: TodayEvent, onOpen: (String) -> Unit) {
    val c = LocalColors.current
    val density = LocalRowDensity.current
    val tone = c.tone(e.color) ?: c.tone("blue")!!
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp)
            .clip(RoundedCornerShape(EnsydoTokens.radius.row))
            .tap { onOpen(e.key) }
            .testTag("event-" + e.key)
            .padding(start = 8.dp, end = 8.dp, top = density.top, bottom = density.bottom)
            .alpha(if (e.past) PAST_ALPHA else 1f),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(30.dp), contentAlignment = Alignment.CenterStart) {
                val dot = Modifier.padding(start = 4.dp).size(8.dp)
                if (e.free) {
                    Box(dot.border(1.dp, tone.fill, CircleShape))
                } else {
                    Box(dot.background(tone.fill, CircleShape))
                }
            }
            BasicText(
                e.title.ifEmpty { stringResource(R.string.untitled) },
                Modifier.weight(1f),
                style = Type.rowTitle.copy(
                    color = c.foreground,
                    textDecoration = if (e.past) TextDecoration.LineThrough else null,
                ),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (e.joinUrl != null) Ico(LucidePaths.Video, c.mutedForeground, 14.dp, modifier = Modifier.padding(start = 6.dp))
            Txt(
                scheduleTime(e.time),
                Type.xs.copy(fontFeatureSettings = "tnum"),
                c.mutedForeground,
                Modifier.padding(start = 8.dp).testTag("event-time-" + e.key),
            )
        }
    }
}

/** The "now" line under the titles, in Today's colour. */
@Composable
private fun NowLine() {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(start = 8.dp + 8.dp + 30.dp, end = 16.dp)
            .height(2.dp)
            .background(LocalColors.current.today, RoundedCornerShape(1.dp))
            .testTag("schedule-now"),
    )
}

/** A past event: faint (the web's 55 %). */
private const val PAST_ALPHA = 0.55f

/** A Today with every section, for previews and the screenshot test. */
internal val sampleToday = TodayModel(
    date = "2026-12-16",
    groups = listOf(
        TodayGroup("pinned", TodaySection.Pinned, null, listOf(TaskRow("p1", "Renew the passport", false, "inbox"))),
        TodayGroup("overdue", TodaySection.Overdue, null, listOf(TaskRow("o1", "Send the invoice", false, "work"))),
        TodayGroup(
            "list:inbox",
            TodaySection.List,
            "Inbox",
            listOf(TaskRow("t1", "Call the dentist", false, "inbox"), TaskRow("t2", "Water the plants", false, "inbox")),
        ),
        TodayGroup("list:work", TodaySection.List, "Work", listOf(TaskRow("t3", "Review the release notes", false, "work"))),
        TodayGroup("evening", TodaySection.Evening, null, listOf(TaskRow("e1", "Read a chapter", false, "inbox"))),
        TodayGroup("done", TodaySection.Done, null, listOf(TaskRow("d1", "Morning run", true, "inbox"))),
    ),
)

/** [sampleToday] with the routines due today above it. */
internal val sampleTodayWithRoutines = sampleToday.copy(routines = sampleTodayRoutines)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun TodayPreview() {
    EnsydoTheme {
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
    }
}
