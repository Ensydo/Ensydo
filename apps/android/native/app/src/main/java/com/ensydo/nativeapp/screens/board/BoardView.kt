package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView

/** A column's room: what the core's columns hold, and the Completed column after them. */
private sealed interface Shown {
    val key: String

    data class Tasks(val column: BoardColumn) : Shown {
        override val key get() = column.key
    }

    data class Done(val tasks: List<TaskRow>) : Shown {
        override val key get() = "done"
    }
}

/**
 * A list's board (the web's `BoardView.svelte` on a phone): a row of columns, each as wide as most
 * of the screen and snapping to its middle, each scrolling its own cards. The Completed column
 * comes last while the core offers it ([BoardModel.doneColumn]) and has tasks, and on a phone
 * only while the Completed chip is on ([showDone]), as the web's. The column in view is the
 * one the bottom bar's + adds to ([Chrome.boardSection]).
 */
// @feature:board.columns
@Composable
fun BoardColumns(
    board: BoardModel,
    showDone: Boolean,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    // On a phone, the Completed column shows only while the Completed chip is on (the web's).
    val doneOpen = showDone || !isPhone()
    val shown = remember(board, doneOpen) {
        board.columns.map { Shown.Tasks(it) } +
            if (board.doneColumn && doneOpen && board.done.isNotEmpty()) listOf(Shown.Done(board.done)) else emptyList()
    }
    val state = rememberLazyListState()
    val width = columnWidth()
    // The column in view (the one nearest the start once snapped): the +'s new task goes to its end.
    val inView by remember(state, shown) {
        derivedStateOf {
            // The column nearest the board's middle (where columns snap).
            val info = state.layoutInfo
            val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
            val nearest = info.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - middle) }
            (nearest?.let { shown.getOrNull(it.index) } as? Shown.Tasks)?.column?.section
        }
    }
    LaunchedEffect(inView) { ui.boardSection = inView }
    androidx.compose.runtime.DisposableEffect(ui) { onDispose { ui.boardSection = null } }
    LazyRow(
        modifier.fillMaxWidth().testTag("board"),
        state = state,
        contentPadding = PaddingValues(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        flingBehavior = rememberSnapFlingBehavior(state, SnapPosition.Center),
    ) {
        items(shown, key = { it.key }, contentType = { if (it is Shown.Done) "done" else "column" }) { col ->
            when (col) {
                is Shown.Tasks -> TasksColumn(board, col.column, board.options.view.cards == true, board.options.lines, ui, onOpenTask, onCheck, Modifier.width(width))
                is Shown.Done -> DoneColumn(col.tasks, ui, onOpenTask, onCheck, Modifier.width(width))
            }
        }
    }
}

/** A phone's width (the web's `shell.phone`), not a tablet's. */
@Composable
private fun isPhone(): Boolean = LocalConfiguration.current.screenWidthDp < 600

/** A column's width: most of a phone's screen (the web's `85vw`), else the web's default column. */
@Composable
private fun columnWidth(): Dp = if (isPhone()) LocalConfiguration.current.screenWidthDp.dp * 0.85f else 320.dp

/** The bottom's room under a column's cards: the bottom bar floats over it. */
@Composable
private fun bottomRoom(): Dp = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + 96.dp

// @feature:board.cards
@Composable
private fun TasksColumn(
    board: BoardModel,
    column: BoardColumn,
    cards: Boolean,
    lines: Int,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    modifier: Modifier,
) {
    val c = LocalColors.current
    // The tasks without a section: named after the list while it has none, else "No section".
    val head = column.head ?: PartHead.Section("", if (board.hasSections) stringResource(R.string.no_section) else board.name)
    // The column's grey runs to its last card, one rounded box (the web's), the bottom bar's room under it.
    Column(modifier.fillMaxHeight().padding(bottom = bottomRoom()).testTag("column-${column.key}")) {
        Column(if (cards) Modifier.clip(RoundedCornerShape(CARDS_RADIUS)).background(c.cardsColumn) else Modifier) {
            PartHeadingRow(head, column.count, folded = false, onTap = null, background = if (cards) c.cardsColumn else c.background)
            LazyColumn(
                Modifier.fillMaxWidth().weight(1f, fill = false),
                contentPadding = PaddingValues(start = if (cards) CARDS_PAD else 0.dp, end = if (cards) CARDS_PAD else 0.dp, bottom = if (cards) CARDS_PAD else 0.dp),
                verticalArrangement = Arrangement.spacedBy(if (cards) CARD_GAP else 0.dp),
            ) {
                items(column.cards, key = { it.id }, contentType = { "card" }) { card ->
                    Card(card, cards, lines, ui, onOpenTask, onCheck)
                }
            }
        }
    }
}

/** A card: its task's row and its subtasks' under it, on white while the board shows cards (the web's `[data-board-card]`). */
@Composable
private fun Card(card: BoardCard, cards: Boolean, lines: Int, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit) {
    val c = LocalColors.current
    Column(
        Modifier
            .fillMaxWidth()
            .testTag("card-${card.id}")
            .then(if (cards) Modifier.clip(RoundedCornerShape(CARD_RADIUS)).background(c.cardsCard) else Modifier),
    ) {
        TaskRowView(
            task = card.row.task,
            ui = ui,
            onOpen = { onOpenTask(card.row.task) },
            onCheck = onCheck,
            lines = lines,
            description = card.row.description,
        )
        for (sub in card.subtasks) {
            TaskRowView(
                task = sub.task,
                ui = ui,
                onOpen = { onOpenTask(sub.task) },
                onCheck = onCheck,
                lines = lines,
                description = sub.description,
                modifier = Modifier.padding(start = INDENT * sub.depth),
            )
        }
    }
}

// @feature:board.completed-column
@Composable
private fun DoneColumn(tasks: List<TaskRow>, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit, modifier: Modifier) {
    val c = LocalColors.current
    Column(modifier.fillMaxHeight().testTag("column-done")) {
        PartHeadingRow(PartHead.Completed, tasks.size, folded = false, onTap = null, background = c.background)
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = bottomRoom())) {
            items(tasks, key = { it.id }, contentType = { "done" }) { t ->
                TaskRowView(task = t, ui = ui, onOpen = { onOpenTask(t) }, onCheck = onCheck)
            }
        }
    }
}

/** A subtask's indent in a card (the list's). */
private val INDENT = 24.dp

/** The web's `--cards-pad`, `--cards-radius`, a card's `rounded-lg` and the gap under it. */
private val CARDS_PAD = 9.dp
private val CARDS_RADIUS = 12.dp
private val CARD_RADIUS = 8.dp
private val CARD_GAP = 6.dp

// Samples ------------------------------------------------------------------------------------------

private fun t(id: String, title: String, done: Boolean = false) = TaskRow(id, title, done, "work")

private fun card(id: String, title: String, vararg subs: String) =
    BoardCard(PartRow(t(id, title), 0), subs.mapIndexed { i, s -> PartRow(t("$id-$i", s), 1) })

/** A board with a "No section" column, two sections (one empty) and completed tasks, for previews and the screenshot test. */
internal val sampleBoard = BoardModel(
    id = "work",
    name = "Work",
    options = ListOptions(
        group = "section", sort = "manual", dir = "asc", doneMode = DoneMode.Off,
        groupings = listOf("section", "due", "priority", "tag"), sortings = listOf("manual", "due", "priority", "title", "changed"),
        view = ViewConfig("section", "manual", "asc", cards = true),
    ),
    hasSections = true,
    columns = listOf(
        BoardColumn("none", "none", null, listOf(card("n1", "Call the landlord")), 1),
        BoardColumn(
            "sec:s1", "sec:s1", PartHead.Section("s1", "Doing", first = true),
            listOf(card("a", "Write the quarterly report", "Collect the numbers", "Draft the summary"), card("b", "Book the flights to Lisbon")),
            2,
        ),
        BoardColumn("sec:s2", "sec:s2", PartHead.Section("s2", "Next week", last = true), emptyList(), 0),
    ),
    done = listOf(t("d1", "Renew the passport", done = true)),
    doneColumn = true,
)
