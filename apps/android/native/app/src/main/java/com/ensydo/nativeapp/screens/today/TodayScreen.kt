package com.ensydo.nativeapp.screens.today

import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.SECTION_GAP
import com.ensydo.nativeapp.screens.list.sectionTone
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.lucide.Star
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Repeat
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
import com.ensydo.nativeapp.screens.calendar.EventSheet
import com.ensydo.nativeapp.screens.calendar.EventRowView
import com.ensydo.nativeapp.screens.calendar.NowLine
import com.ensydo.nativeapp.screens.calendar.heldEvent
import com.ensydo.nativeapp.screens.calendar.nowBefore
import androidx.compose.runtime.produceState
import kotlinx.coroutines.delay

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
    EventSheet(openEvent, { key -> heldEvent(key, vm::holdEvent, vm::releaseEvent) }, onDismiss = { openEvent = null })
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
        RoutinesHead(routinesFolded, onFoldRoutines, routineTaps.add)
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

/**
 * A heading of Today: the same as a list's sections' ([HeadingRow], the web's `SectionHeader` in
 * TaskGroups): Pinned, Overdue and Completed as a list's groups, a list's in its icon and colour,
 * This evening with its moon. A gap above it, as above a list's sections.
 */
@Composable
private fun SectionHead(group: TodayGroup) {
    val c = LocalColors.current
    val tag = Modifier.testTag("section-" + group.key)
    Column {
        Spacer(Modifier.height(SECTION_GAP))
        when (group.section) {
            TodaySection.Pinned -> PartHeadingRow(PartHead.Pinned, folded = false, onTap = null, modifier = tag)
            TodaySection.Overdue -> PartHeadingRow(PartHead.Group("overdue", null, 0, 0, null, null), folded = false, onTap = null, modifier = tag)
            TodaySection.Done -> PartHeadingRow(PartHead.Completed, folded = false, onTap = null, modifier = tag)
            TodaySection.Evening -> HeadingRow(
                stringResource(R.string.this_evening), folded = false, onTap = null, modifier = tag,
                icon = LucidePaths.Moon, iconColor = c.mutedForeground,
            )
            TodaySection.List -> HeadingRow(
                group.name.orEmpty(), folded = false, onTap = null, modifier = tag,
                tone = sectionTone(group.color, group.inbox),
                lead = { ListMark(group.inbox, group.color, group.icon, size = 16.dp) },
            )
        }
    }
}

/** The routines' heading: "Routines", folded by a tap, + for a new one of the user's own. */
@Composable
private fun RoutinesHead(folded: Boolean, onFold: () -> Unit, add: (() -> Unit)?) {
    val c = LocalColors.current
    val label = stringResource(R.string.habit_new)
    HeadingRow(
        stringResource(R.string.list_habits),
        folded,
        onFold,
        Modifier.testTag("habits-heading"),
        icon = LucidePaths.Repeat,
        iconColor = c.mutedForeground,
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
    item(key = "head:schedule", contentType = "head") {
        HeadingRow(
            stringResource(R.string.schedule), folded = false, onTap = null, modifier = Modifier.testTag("section-schedule"),
            icon = LucidePaths.CalendarDays, iconColor = LocalColors.current.mutedForeground,
        )
    }
    items(events.chips, key = { "event:" + it.key }, contentType = { "event" }) { EventRowView(it, onOpen) }
    events.rows.forEachIndexed { i, e ->
        if (nowBefore(events.rows, i, now)) {
            item(key = "now", contentType = "now") { NowLine() }
        }
        item(key = "event:" + e.key, contentType = "event") { EventRowView(e, onOpen) }
    }
}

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
            icon = ListGlyph.Lucide(LucidePaths.Inbox),
            inbox = true,
        ),
        TodayGroup(
            "list:work",
            TodaySection.List,
            "Work",
            listOf(TaskRow("t3", "Review the release notes", false, "work")),
            icon = ListGlyph.Lucide(LucidePaths.Star),
            color = "violet",
        ),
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
