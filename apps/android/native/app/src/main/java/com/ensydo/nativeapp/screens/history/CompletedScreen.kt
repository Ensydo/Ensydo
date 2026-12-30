package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.layout.Box
import com.ensydo.nativeapp.ui.sticks
import com.ensydo.nativeapp.ui.rememberStuckHead
import com.ensydo.nativeapp.ui.SectionHeads
import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.ChoiceChip
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.stayingHeight
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.PageJump
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CircleCheck

/** History's Completed and Won't do, from its view model: the screen's state in, taps out. */
@Composable
fun CompletedScreen(vm: CompletedViewModel, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit) {
    val state by vm.state.collectAsState()
    CompletedContent(state, ui, rememberLazyListState(), onOpenTask, onCheck, vm::showWontdo, vm::fold, vm::more)
}

/**
 * History's Completed (CompletedView.svelte): every list's completed tasks by the day they were
 * done, newest first, each row saying its list; a day's heading folds it. Won't do is its tab
 * (shown once a task is closed so), the won't-do ones the same way. More come as it scrolls.
 */
// @feature:history.completed
@Composable
fun CompletedContent(
    state: ScreenState<CompletedModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onWontdo: (Boolean) -> Unit,
    onFold: (String) -> Unit,
    onMore: () -> Unit,
) {
    val c = LocalColors.current
    val model = (state as? ScreenState.Ready)?.model
    val head = PageHead(
        stringResource(if (model?.wontdo == true) R.string.wontdo_name else R.string.view_completed),
        LucidePaths.CircleCheck,
        c.mutedForeground,
        subtitle = stringResource(if (model?.wontdo == true) R.string.view_wontdo_subtitle else R.string.view_completed_subtitle),
    )
    // Near the end while the core has more: a page more, once per model.
    val more by rememberUpdatedState(onMore)
    val nearEnd by remember(listState) {
        derivedStateOf {
            val info = listState.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - 10
        }
    }
    LaunchedEffect(model, nearEnd) { if (model?.more == true && nearEnd) more() }
    // The day you're in, under a header that stays (6aetNYqr).
    val fold by rememberUpdatedState(onFold)
    val sections = remember(model) {
        model?.let { m ->
            val days = m.days.associateBy { it.day }
            val starts = dayStarts(m)
            SectionHeads(
                sectionOf = { index, _ -> starts.lastOrNull { it.first <= index }?.second },
                indexOf = { k -> starts.firstOrNull { it.second == k }?.first },
                folded = { days[it]?.folded == true },
            ) { k -> days[k]?.let { d -> DayHead(d) { fold(d.day) } } }
        }
    }
    // @feature:views.jump-menu
    val linePx = with(LocalDensity.current) { stayingHeight().roundToPx() }
    val jump = remember(model, linePx) {
        model?.let { m ->
            val starts = dayStarts(m)
            PageJump(
                m.days.size,
                linePx,
                { sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ -> starts.lastOrNull { it.first <= index }?.second } },
                { k -> starts.firstOrNull { it.second == k }?.first },
            ) { m.days.map { JumpSection(it.day, dayLabel(it.day, it.days, it.thisYear), it.count) } }
        }
    }
    Page(head, ui, listState, Modifier.testTag(Route.Completed.tag), more = false, stuck = rememberStuckHead(ui, listState, sections), jump = jump) {
        if (model == null) return@Page
        if (model.hasWontdo || model.wontdo) {
            item(key = "tabs", contentType = "tabs") {
                FlowRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceChip(stringResource(R.string.view_completed), !model.wontdo, "completed-tab-done") { onWontdo(false) }
                    ChoiceChip(stringResource(R.string.wontdo_name), model.wontdo, "completed-tab-wontdo") { onWontdo(true) }
                }
            }
        }
        if (model.days.isEmpty()) {
            item(key = "empty") { EmptyState(stringResource(if (model.wontdo) R.string.empty_wontdo else R.string.empty_completed)) }
        }
        for (d in model.days) {
            item(key = "day:" + d.day, contentType = "head") {
                Box(Modifier.sticks(d.day)) { DayHead(d) { onFold(d.day) } }
            }
            items(d.rows, key = { d.day + "/" + it.id }, contentType = { "task" }) { row ->
                SwipeRow(task = row, ui = ui, onCheck = onCheck) {
                    TaskRowView(task = row, ui = ui, onOpen = { onOpenTask(row) }, onCheck = onCheck, showList = true, tinted = true)
                }
            }
        }
    }
}

/** A day's heading: how many, folded by a tap. */
@Composable
private fun DayHead(d: CompletedDay, onFold: () -> Unit) = HeadingRow(
    dayLabel(d.day, d.days, d.thisYear),
    d.folded,
    onTap = onFold,
    modifier = Modifier.testTag("completed-day-" + d.day),
    end = { Txt(d.count.toString(), Type.bar, LocalColors.current.mutedForeground, Modifier.padding(end = 12.dp)) },
)

/** The list item each day's heading is, after the page's header and the tabs. */
internal fun dayStarts(model: CompletedModel): List<Pair<Int, String>> {
    var i = 1 + if (model.hasWontdo || model.wontdo) 1 else 0
    return model.days.map { d -> (i to d.day).also { i += 1 + d.rows.size } }
}

/** A Completed page with a few days, for previews and the screenshot test. */
internal val sampleCompleted = CompletedModel(
    wontdo = false,
    hasWontdo = true,
    days = listOf(
        CompletedDay(
            "2026-12-16", 0, true, 2, false,
            listOf(
                TaskRow("t1", "Pay the electricity bill", done = true, listId = "l1", listName = "Home"),
                TaskRow("t2", "Send the slides to Ana", done = true, listId = "l2", listName = "Work"),
            ),
        ),
        CompletedDay("2026-12-15", -1, true, 4, true, emptyList()),
        CompletedDay(
            "2026-12-02", -14, true, 1, false,
            listOf(TaskRow("t3", "Book the flights", done = true, listId = "l1", listName = "Home")),
        ),
    ),
    more = false,
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun CompletedPreview() {
    EnsydoTheme {
        CompletedContent(ScreenState.Ready(sampleCompleted), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, {}, {}, {})
    }
}
