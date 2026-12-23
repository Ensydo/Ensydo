package com.ensydo.nativeapp.screens.area

import android.content.res.Configuration
import com.ensydo.nativeapp.ui.PlusGroup
import com.ensydo.nativeapp.ui.LocalMotion
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Immutable
import androidx.compose.ui.layout.layout
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.ViewOptionsCard
import com.ensydo.nativeapp.ui.HeaderCard
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.pageInset
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.saveable.rememberSaveable
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.Taps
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
import androidx.compose.foundation.layout.Row
import com.ensydo.nativeapp.screens.list.Chip
import com.ensydo.nativeapp.screens.list.ChipIcon
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.ui.IslandSection
import com.ensydo.nativeapp.ui.PILL_GROWN
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.lucide.ArrowDownToLine
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleCheck

/** An area's page from its view model: the screen's state in, taps out. */
// @feature:areas.page
@Composable
fun AreaScreen(
    vm: AreaViewModel,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    /** The area is gone (deleted, or no longer shared while open): the page leaves, as a trashed list's does. */
    onMissing: () -> Unit,
    /** Under the page the back gesture takes away: it leaves only once it's on top. */
    below: Boolean = false,
    /** What the board's routines' taps go through (and their details, over the page); null: none. */
    routines: RoutineLayerViewModel? = null,
    /** Signed out: a routine's Share isn't offered. */
    local: Boolean = false,
) {
    val state by vm.state.collectAsState()
    val board by vm.board.collectAsState()
    val width by vm.columnWidth.collectAsState()
    LaunchedEffect(state, below) { if (!below && state is ScreenState.Missing) onMissing() }
    // A routine's details over the page while one is open (its id).
    var routineOpen by rememberSaveable { mutableStateOf<String?>(null) }
    val routineTaps = rememberAreaRoutineTaps((board as? ScreenState.Ready)?.model, routines) { routineOpen = it }
    Box(Modifier.fillMaxSize()) {
        AreaContent(
            state, ui, rememberLazyListState(), onOpenList, onOpenTask, onCheck, vm::window,
            board = board,
            view = AreaViewTaps(vm::setLayout, vm::setView, vm::resetView, vm::useForNewLists, width, vm::setColumnWidth, vm::dragColumnWidth),
            onCycleDone = vm::cycleDone,
            onSetDone = vm::setDoneMode,
            routineTaps = routineTaps,
        )
        if (routines != null) RoutineLayer(routines, ui, routineOpen, { routineOpen = it }, local)
    }
}

/**
 * What the area board's routine rows do (`ListHabits.svelte` with the area): check in on the
 * board's day, open the details over the page ([onOpen]) and Join. No + on the heading: a new
 * routine can't go into an area (the core's routine editor offers no area), so the web's + there
 * makes a personal one that never shows in the column.
 */
// @feature:areas.board
@Composable
private fun rememberAreaRoutineTaps(
    board: AreaBoardModel?,
    layer: RoutineLayerViewModel?,
    onOpen: (String) -> Unit,
): RoutineTaps {
    val today = board?.today.orEmpty()
    val open by rememberUpdatedState(onOpen)
    return remember(layer, today) {
        if (layer == null) {
            RoutineTaps()
        } else {
            RoutineTaps(
                check = { r -> if (today.isNotEmpty()) layer.checkin(r.id, today, Taps.ring()) },
                open = { open(it) },
                join = { layer.join(it) },
                screens = layer.screens,
            )
        }
    }
}

/** What the area's View options do (as a list's: [com.ensydo.nativeapp.screens.list.ListViewModel]). */
@Immutable
class AreaViewTaps(
    val onLayout: (String) -> Unit,
    val onView: (ViewConfig) -> Unit,
    val onReset: (ViewConfig?) -> Unit,
    val onUseForNew: (ViewConfig) -> Unit,
    /** The Column width slider's value while it's dragged (dp). */
    val columnWidth: Int?,
    val onColumnWidth: (Int) -> Unit,
    val onColumnWidthDrag: (Int) -> Unit,
)

/**
 * An area's page (the web's `SublistSections`): each of its lists as a heading with the list's
 * mark, name and open count, which opens the list, over its open tasks, subtasks indented under
 * them; the pill names the list under it, as a list's sections (C3b). The rows of a window not
 * read yet are placeholders of a row's height. Stateless, for previews and screenshots.
 */
@Composable
fun AreaContent(
    state: ScreenState<AreaModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    /** Its board, while it's laid out as one ([AreaModel.board]). */
    board: ScreenState<AreaBoardModel> = ScreenState.Loading,
    /** Its View options; null: none (previews). */
    view: AreaViewTaps? = null,
    onCycleDone: () -> Unit = {},
    onSetDone: (DoneMode) -> Unit = {},
    /** What its board's routines do. */
    routineTaps: RoutineTaps = RoutineTaps(),
) {
    val model = (state as? ScreenState.Ready)?.model
    val head = listHead(model?.name?.ifEmpty { stringResource(R.string.untitled) } ?: "", model?.icon, model?.color)
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    // The list under the pill names itself there (C3b, 3KkysFsI): only its id is read here.
    val linePx = with(density) { (status + 6.dp + PILL_GROWN).roundToPx() }
    val starts = remember(model) { model?.let(::headStarts).orEmpty() }
    val currentId by remember(starts, linePx) {
        derivedStateOf { sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ -> starts.lastOrNull { it.first <= index }?.second } }
    }
    val currentPart = currentId?.let { id -> model?.lists?.firstOrNull { it.id == id } }
    var sectionsOpen by remember { mutableStateOf(false) }

    // Which of the core's items the rows on screen are, for the view model to read around them.
    val shown by rememberUpdatedState(model)
    LaunchedEffect(listState) {
        snapshotFlow {
            val m = shown?.takeIf { it.windowed }
            val visible = listState.layoutInfo.visibleItemsInfo
            if (m == null || visible.isEmpty()) null else coreRange(m, visible.first().index, visible.last().index)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }

    val insetPx = with(density) { pageInset().roundToPx() }
    val options = model?.options
    // The model went: the View options over it go too.
    LaunchedEffect(options == null) { if (options == null && ui.headerMenu == HeaderMenu.View) ui.headerMenu = null }
    Box(Modifier.fillMaxSize()) {
    Page(
        head,
        ui,
        listState,
        Modifier.testTag(Route.Area.TAG),
        // @feature:areas.board
        onView = if (options != null && view != null) ({ ui.headerMenu = HeaderMenu.View }) else null,
        section = currentPart?.takeIf { model?.board != true }?.let { p -> sublistIsland(p) },
        onSection = { sectionsOpen = true },
        sectionMenu = {
            model?.takeIf { !it.board }?.let { m ->
                val untitled = stringResource(R.string.untitled)
                SectionJumpMenu({ m.lists.map { p -> JumpSection(p.id, p.name.ifEmpty { untitled }, p.open) } }, { id -> starts.firstOrNull { it.second == id }?.first }, listState, linePx, currentId, sectionsOpen) { sectionsOpen = false }
            }
        },
    ) {
        // Nothing until the core's first model: no spinner for the few ms it takes.
        if (model != null && model.board) {
            // A board fills the page under its header: its columns scroll on their own.
            val b = (board as? ScreenState.Ready)?.model
            if (b != null) item(key = "board", contentType = "board") {
                AreaBoard(
                    b, ui, onOpenList, onOpenTask, onCheck,
                    columnWidth = view?.columnWidth,
                    routineTaps = routineTaps,
                    modifier = Modifier.fillParentMaxHeight().layout { m, k ->
                        val h = (k.maxHeight - insetPx).coerceAtLeast(0)
                        val p = m.measure(k.copy(minHeight = h, maxHeight = h))
                        layout(p.width, h) { p.place(0, 0) }
                    },
                )
            }
        } else if (model != null) {
            area(model, ui, onOpenList, onOpenTask, onCheck, onCycleDone, onSetDone)
        }
    }
    // View options: as a list's, without grouping or a Completed column (the columns are the lists).
    if (view != null) {
        HeaderCard(open = ui.headerMenu == HeaderMenu.View && options != null, onDismiss = { ui.headerMenu = null }, width = VIEW_CARD_WIDTH) {
            val last = options ?: return@HeaderCard
            ViewOptionsCard(
                last, view.onView, view.onReset, view.onUseForNew, board = model?.board == true, onLayout = view.onLayout,
                // A phone's columns are its pages: only a tablet's take a width.
                columnWidth = if (isPhone()) null else view.columnWidth ?: last.columnWidth,
                onColumnWidth = view.onColumnWidth,
                onColumnWidthDrag = view.onColumnWidthDrag,
                offersDone = false,
            )
        }
    }
    }
}

/** The View options card's width (the web's `min(22rem, 100vw - 1.5rem)`, a list's). */
private val VIEW_CARD_WIDTH = 352.dp

/** A list's heading (the web's sublist heading): its mark, name and open count; it opens the list. */
@Composable
private fun SublistHeading(part: AreaPart, onOpenList: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    PartHeadingRow(
        PartHead.Section(part.id, part.name.ifEmpty { stringResource(R.string.untitled) }),
        folded = false,
        onTap = { onOpenList(part.id) },
        folds = false,
        modifier = modifier,
        end = { Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp) },
        lead = { ListMark(false, part.color, part.icon, size = 16.dp) },
    )
}

/** A list in the pill: its mark and name (C3b). */
@Composable
private fun sublistIsland(part: AreaPart): IslandSection = IslandSection(
    part.id,
    part.name.ifEmpty { stringResource(R.string.untitled) },
    LocalColors.current.foreground,
    lead = { ListMark(false, part.color, part.icon, size = 16.dp) },
)

private fun LazyListScope.area(
    model: AreaModel,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onCycleDone: () -> Unit,
    onSetDone: (DoneMode) -> Unit,
) {
    // The Completed chip (the web's filter bar on an area's page): completed subtasks under their
    // tasks, and the area's own completed tasks in a Completed section.
    // @feature:areas.page
    if (model.chip) {
        item(key = "chip", contentType = "chip") { AreaDoneChip(model, onCycleDone) }
    }
    if (model.lists.isEmpty()) {
        item(key = "empty") { EmptyState(stringResource(R.string.area_lists_empty)) }
    }
    for (part in model.parts) {
        item(key = "gap:" + part.id, contentType = "gap") { Spacer(Modifier.height(SECTION_GAP)) }
        item(key = "head:" + part.id, contentType = "head") {
            if (part.id == AreaModel.DONE) {
                // Its heading turns the chip off, as a list's Completed heading does.
                PartHeadingRow(PartHead.Completed, false, { onSetDone(DoneMode.Off) }, Modifier.testTag("area-completed"))
            } else {
                SublistHeading(part, onOpenList, Modifier.testTag("area-list-" + part.id))
            }
        }
        items(part.rows, key = { part.id + "/" + it.task.id }, contentType = { if (it.placeholder) "placeholder" else "task" }) { row ->
            // A row not read yet: its room, until its window comes.
            if (row.placeholder) {
                Spacer(Modifier.fillMaxWidth().height(ROW_HEIGHT))
                return@items
            }
            SwipeRow(
                task = row.task,
                ui = ui,
                onCheck = onCheck,
                inset = INDENT * row.depth,
                modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = null),
            ) {
                TaskRowView(
                    task = row.task,
                    ui = ui,
                    onOpen = { onOpenTask(row.task) },
                    onCheck = onCheck,
                    description = row.description,
                    // Into its list, beside it (a subtask: below its task's).
                    plusGroup = PlusGroup("all").takeIf { row.depth == 0 && part.id != AreaModel.DONE },
                    sub = row.depth > 0,
                    // Subtasks sit under their parent, indented.
                    modifier = Modifier.padding(start = INDENT * row.depth),
                )
            }
        }
    }
}

/** The room above a list's heading (the web's mt-4), a subtask's indent and a one-line row's height (a list's). */
private val SECTION_GAP = 16.dp
private val INDENT = 24.dp
private val ROW_HEIGHT = 44.dp

/** The items above the first part: the page's header, the Completed chip and the empty state when they're there. */
private fun itemsAbove(model: AreaModel) = 1 + (if (model.chip) 1 else 0) + if (model.lists.isEmpty()) 1 else 0

/** Calls [on] with each part and the list index of its heading, as [area] lays the items out. */
private inline fun walk(model: AreaModel, on: (AreaPart, Int) -> Unit) {
    var i = itemsAbove(model)
    for (part in model.parts) {
        i++ // the gap
        on(part, i)
        i += 1 + part.rows.size
    }
}

/** Each list heading's item index and the list's id, in order: where each section starts. */
internal fun headStarts(model: AreaModel): List<Pair<Int, String>> {
    val out = ArrayList<Pair<Int, String>>()
    walk(model) { part, i -> out.add(i to part.id) }
    return out
}

/**
 * The core's items (`AreaPart.at` on) the rows among list items [first] to [last] are, as [area]
 * lays them out; null when none is a row.
 */
internal fun coreRange(model: AreaModel, first: Int, last: Int): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    walk(model) { part, i ->
        val rowsAt = i + 1
        val a = maxOf(first, rowsAt)
        val b = minOf(last, rowsAt + part.rows.size - 1)
        if (a <= b && part.at >= 0) {
            lo = minOf(lo, part.at + a - rowsAt)
            hi = maxOf(hi, part.at + b - rowsAt)
        }
    }
    return if (hi < 0) null else lo..hi
}

private fun row(list: String, id: String, title: String, depth: Int = 0) = PartRow(TaskRow(id, title, false, list), depth)

/** An area with lists of each kind (a coloured one with a subtask, an emoji, one with nothing open), for previews and the screenshot test. */
internal val sampleArea = AreaModel(
    id = "home",
    name = "Home",
    icon = null,
    color = "green",
    lists = listOf(
        AreaPart("chores", "Chores", null, "blue", 2, listOf(row("chores", "c1", "Take out the bins"), row("chores", "c2", "Clean the kitchen"), row("chores", "c3", "Wipe the counters", 1))),
        AreaPart("garden", "Garden", ListGlyph.Emoji("🌱"), null, 1, listOf(row("garden", "g1", "Plant the tulip bulbs"))),
        AreaPart("repairs", "Repairs", null, "orange", 0, emptyList()),
    ),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AreaPreview() {
    EnsydoTheme {
        AreaContent(ScreenState.Ready(sampleArea), remember { Chrome() }, rememberLazyListState(), {}, {}, { _, _ -> })
    }
}

/** The area's Completed chip: cycles off, inline, section; counts what it would show. */
@Composable
private fun AreaDoneChip(model: AreaModel, onCycleDone: () -> Unit) {
    val mode = model.doneMode
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).testTag("filter-bar")) {
        Chip(
            stringResource(R.string.view_completed),
            mode != DoneMode.Off,
            "filter-completed",
            onCycleDone,
            count = model.doneTotal,
            icon = { ChipIcon(if (mode == DoneMode.Section) LucidePaths.ArrowDownToLine else LucidePaths.CircleCheck, mode != DoneMode.Off) },
        )
    }
}
