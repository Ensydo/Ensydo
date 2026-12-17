package com.ensydo.nativeapp.screens.today

import android.content.res.Configuration
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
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

/** Today, from its view model: the screen's state in, taps out. */
@Composable
fun TodayScreen(
    vm: TodayViewModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
) {
    val state by vm.state.collectAsState()
    TodayContent(state, ui, rememberLazyListState(), onOpenTask, onCheck)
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
) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500)
    Page(head, ui, listState, Modifier.testTag(Route.Today.tag)) {
        when (state) {
            // Nothing until the core's first model: no spinner for the few ms it takes.
            ScreenState.Loading, ScreenState.Missing, ScreenState.Failed -> Unit
            is ScreenState.Ready -> today(state.model, ui, onOpenTask, onCheck)
        }
    }
}

private fun LazyListScope.today(
    model: TodayModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
) {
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
    Txt(
        title,
        Type.rowSemibold,
        LocalColors.current.mutedForeground,
        Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 4.dp).testTag("section-" + group.key),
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

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun TodayPreview() {
    EnsydoTheme {
        TodayContent(ScreenState.Ready(sampleToday), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
    }
}
