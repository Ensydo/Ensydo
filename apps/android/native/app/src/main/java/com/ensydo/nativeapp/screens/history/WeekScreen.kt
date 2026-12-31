package com.ensydo.nativeapp.screens.history

import android.content.res.Configuration
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.today.RescheduleSheet
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CalendarArrowLeft
import com.ensydo.nativeapp.ui.lucide.CircleSlash
import com.ensydo.nativeapp.ui.rowIcon
import com.ensydo.nativeapp.ui.tokens.Radii
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle

/** Your week, from its view model: the screen's state in, Move and Let go out. */
@Composable
fun WeekScreen(vm: WeekViewModel, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onLetGo: (TaskRow, Boolean) -> Unit) {
    val state by vm.state.collectAsState()
    WeekContent(state, ui, rememberLazyListState(), onOpenTask, vm::move, onLetGo, vm::showAll)
}

/**
 * Your week (WeekView.svelte): what got done in the last seven days, day by day, and what has
 * waited more than a week, the longest first, each with Move and Let go (won't do, with Undo; one
 * that repeats asks which). It only looks back: no points, no goals.
 */
// @feature:history.week
@Composable
fun WeekContent(
    state: ScreenState<WeekModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onMove: (String, String) -> Unit,
    onLetGo: (TaskRow, Boolean) -> Unit,
    onAll: () -> Unit,
) {
    val c = LocalColors.current
    val model = (state as? ScreenState.Ready)?.model
    var moving by remember { mutableStateOf<String?>(null) }
    var asking by remember { mutableStateOf<TaskRow?>(null) }
    // @feature:views.jump-menu
    Page(
        PageHead(stringResource(R.string.week_back), LucidePaths.CalendarArrowLeft, c.mutedForeground),
        ui,
        listState,
        Modifier.testTag(Route.Week.tag),
        more = false,
        jump = EndsOnly,
    ) {
        if (model == null) return@Page
        item(key = "done", contentType = "done") { WeekDone(model) }
        item(key = "waiting", contentType = "head") {
            HeadingRow(stringResource(R.string.week_back_waiting), folded = false, onTap = null, modifier = Modifier.testTag("week-waiting"))
        }
        if (model.waiting.isEmpty()) {
            item(key = "none") {
                Txt(stringResource(R.string.week_back_waiting_none), Type.body, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("week-waiting-none"), maxLines = Int.MAX_VALUE)
            }
        }
        items(model.waiting, key = { it.row.id }, contentType = { "waiting" }) { w ->
            WaitingRow(
                w,
                onOpen = { onOpenTask(w.row) },
                onMove = { moving = w.row.id },
                // One that repeats asks which: this one (the next still comes) or the whole series.
                onLetGo = { if (w.row.repeats && w.row.start != null) asking = w.row else onLetGo(w.row, false) },
            )
        }
        if (model.waitingCount > model.waiting.size) {
            item(key = "all") {
                QuietButton(stringResource(R.string.week_back_all, model.waitingCount), null, "week-all", Modifier.padding(horizontal = 4.dp), onAll)
            }
        }
    }
    RescheduleSheet(moving != null, null, onPick = { to -> moving?.let { onMove(it, to) } }, onDismiss = { moving = null })
    LetGoSheet(asking, onDismiss = { asking = null }, onLetGo)
}

/** How many got done, from which day to which, and each day's bar (none when nothing did). */
@Composable
private fun WeekDone(model: WeekModel) {
    val c = LocalColors.current
    val locale = LocalConfiguration.current.locales[0]
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Txt(
            if (model.done > 0) pluralStringResource(R.plurals.week_back_done, model.done, model.done) else stringResource(R.string.week_back_none),
            Type.listSection,
            c.foreground,
            Modifier.semantics { heading() }.testTag("week-done"),
            maxLines = Int.MAX_VALUE,
        )
        if (model.days.isNotEmpty()) {
            val day = DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "MMMd"), locale)
            Txt(
                stringResource(R.string.week_back_range, LocalDate.parse(model.days.first().date).format(day), LocalDate.parse(model.days.last().date).format(day)),
                Type.body,
                c.mutedForeground,
                Modifier.testTag("week-range"),
                maxLines = 2,
            )
        }
        if (model.done > 0) {
            val most = model.days.maxOf { it.done }
            Row(Modifier.padding(top = 16.dp).widthIn(max = 320.dp).fillMaxWidth().testTag("week-days"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (d in model.days) {
                    val date = LocalDate.parse(d.date)
                    val said = stringResource(R.string.week_back_day, date.dayOfWeek.getDisplayName(TextStyle.FULL, locale), d.done)
                    Column(
                        Modifier.weight(1f).clearAndSetSemantics { contentDescription = said },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(Modifier.height(48.dp).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                            val part = if (d.done > 0) maxOf(0.12f, d.done.toFloat() / most) else 0.04f
                            val fill = if (d.done > 0) c.state.copy(alpha = 0.25f) else c.fillQuiet
                            Box(Modifier.fillMaxWidth().fillMaxHeight(part).background(fill, RoundedCornerShape(Radii.radiusSm)))
                        }
                        Txt(date.dayOfWeek.getDisplayName(TextStyle.NARROW_STANDALONE, locale), Type.micro, c.mutedForeground)
                    }
                }
            }
        }
    }
}

/** A waiting task: its title, how long and in which list, and what to do about it. A tap opens it. */
@Composable
private fun WaitingRow(w: Waiting, onOpen: () -> Unit, onMove: () -> Unit, onLetGo: () -> Unit) {
    val c = LocalColors.current
    val title = w.row.title.ifEmpty { stringResource(R.string.untitled) }
    val long = pluralStringResource(
        when (w.unit) {
            Waiting.Unit.Days -> R.plurals.week_back_days
            Waiting.Unit.Weeks -> R.plurals.week_back_weeks
            Waiting.Unit.Months -> R.plurals.week_back_months
        },
        w.count,
        w.count,
    )
    val list = if (w.row.listMark?.inbox == true) stringResource(R.string.list_inbox) else w.row.listName
    Column(Modifier.fillMaxWidth().testTag("week-waiting-${w.row.id}")) {
        Column(Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 2.dp)) {
            Txt(title, Type.rowTitle, c.foreground, maxLines = 3)
            Txt(if (list == null) long else "$long · ${list.ifEmpty { stringResource(R.string.untitled) }}", Type.body, c.mutedForeground, maxLines = 3)
        }
        FlowRow(Modifier.padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            QuietButton(stringResource(R.string.week_back_move), stringResource(R.string.week_back_move_label, title), "week-move-${w.row.id}", onClick = onMove)
            QuietButton(stringResource(R.string.week_back_let_go), stringResource(R.string.week_back_let_go_label, title), "week-let-go-${w.row.id}", onClick = onLetGo)
        }
    }
}

/** A text button in grey: there when it's wanted, not asking for it. [label]: what TalkBack says instead of [text]. */
@Composable
private fun QuietButton(text: String, label: String?, tag: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    TextButton(
        onClick,
        modifier.testTag(tag),
        colors = ButtonDefaults.textButtonColors(contentColor = LocalColors.current.mutedForeground),
    ) { Text(text, if (label != null) Modifier.clearAndSetSemantics { contentDescription = label } else Modifier) }
}

/** Let go of a task that repeats: this one or the whole series, as the card's Won't do asks. */
@Composable
private fun LetGoSheet(task: TaskRow?, onDismiss: () -> Unit, onLetGo: (TaskRow, Boolean) -> Unit) {
    EnsydoSheet(visible = task != null, onDismiss = onDismiss) {
        val pick = { series: Boolean ->
            task?.let { onLetGo(it, series) }
            onDismiss()
        }
        SheetHead(stringResource(R.string.week_back_let_go))
        SheetForm {
            PickGroup(
                listOf(
                    PickRow("week-let-go-once", stringResource(R.string.wontdo_repeat_once), note = stringResource(R.string.page_once_note), icon = rowIcon(LucidePaths.CircleSlash)) { pick(false) },
                    PickRow("week-let-go-series", stringResource(R.string.wontdo_repeat_series), icon = rowIcon(LucidePaths.CircleSlash)) { pick(true) },
                ),
                Modifier.padding(horizontal = 12.dp),
            )
        }
    }
}

/** A week with a few tasks waiting, for previews and the screenshot test. */
internal val sampleWeek = WeekModel(
    days = listOf(2, 1, 0, 4, 2, 3, 1).mapIndexed { i, n -> WeekDay("2026-12-${10 + i}", n) },
    done = 13,
    waiting = listOf(
        Waiting(TaskRow("t1", "Sort the photos from the summer", done = false, listId = "l1", listName = "Home"), 2, Waiting.Unit.Months),
        Waiting(TaskRow("t2", "Ask the landlord about the bike cellar and the second key for the front door", done = false, listId = "l1", listName = "Home"), 3, Waiting.Unit.Weeks),
        Waiting(TaskRow("t3", "Read the insurance letter", done = false, listId = "l2", listName = "Money"), 8, Waiting.Unit.Days),
    ),
    waitingCount = 7,
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun WeekPreview() {
    EnsydoTheme { WeekContent(ScreenState.Ready(sampleWeek), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, { _, _ -> }, {}) }
}
