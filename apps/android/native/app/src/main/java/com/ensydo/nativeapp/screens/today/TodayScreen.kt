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
    Box(Modifier.fillMaxSize()) {
        TodayContent(state, ui, rememberLazyListState(), onOpenTask, onCheck, taps, folded, vm::toggleRoutines)
        if (routines != null) RoutineLayer(routines, ui, open, { open = it }, local)
    }
}

/**
 * Today's page for a state: stateless, so previews and the screenshot test draw it from a fixed
 * model. Each section is a heading and its rows; a row is the list's [TaskRowView].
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
) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500)
    // Who checked in to today's routines: each list's people, watched once per list.
    val faces = rememberRoutineFaces((state as? ScreenState.Ready)?.model?.routines.orEmpty(), routineTaps.screens)
    Page(head, ui, listState, Modifier.testTag(Route.Today.tag)) {
        when (state) {
            // Nothing until the core's first model: no spinner for the few ms it takes.
            ScreenState.Loading, ScreenState.Missing, ScreenState.Failed -> Unit
            is ScreenState.Ready -> today(state.model, ui, onOpenTask, onCheck, routineTaps, faces, routinesFolded, onFoldRoutines)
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
