package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.screens.LeaveWhenGone
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.ListPageScreen
import com.ensydo.nativeapp.screens.list.ListViewModel
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.ViewOptionsCard
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.Taps
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.HeaderCard
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalMixedLists
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.stayingHeight
import com.ensydo.nativeapp.ui.LayoutKeys

/**
 * An area's page: in the List layout its list page ([ListPageScreen] over the core's list screen
 * of the area: its routines and own tasks as its View options group them, then a part per list,
 * whose heading opens it), as the web's `ListView` with `SublistSections`; laid out as a board,
 * the area's board ([AreaBoardPage]). [list] keeps its look for both.
 */
// @feature:areas.page
@Composable
fun AreaScreen(
    list: ListViewModel,
    board: AreaViewModel,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    /** The area is gone (deleted, or no longer shared while open): the page leaves, as a trashed list's does. */
    onMissing: () -> Unit,
    /** Its description written (the core's list description event, as a list's page writes it). */
    onDescribe: (String, String?) -> Unit,
    /** What its description's editor runs on. */
    notesCore: NotesCore,
    /** Its own task let go among its own tasks (the core's batch `drop` on the area); null: no dragging. */
    onDrop: ((id: String, slot: DropSlot) -> Unit)? = null,
    /** Under the page the back gesture takes away: it leaves only once it's on top. */
    below: Boolean = false,
    /** What the routines' taps go through (and their details, over the page); null: none. */
    routines: RoutineLayerViewModel? = null,
    /** Signed out: a routine's Share isn't offered. */
    local: Boolean = false,
) {
    val state by list.state.collectAsState()
    LeaveWhenGone(state, below, onMissing)
    val model = (state as? ScreenState.Ready)?.model
    val head = listHead(model?.name?.ifEmpty { stringResource(R.string.untitled) } ?: "", model?.icon, model?.color, area = true)
    // Its lists' tasks carry their list's colour where the list asks.
    // @feature:lists.color-on-tasks
    if (model?.board != true) {
        CompositionLocalProvider(LocalOpenList provides onOpenList, LocalMixedLists provides true) {
            ListPageScreen(
                list, ui, head, Route.Area.TAG, listState, onOpenTask, onCheck,
                onDrop = onDrop, onDescribe = onDescribe, notesCore = notesCore, routines = routines, local = local,
            )
        }
        return
    }
    val boardState by board.board.collectAsState()
    // @feature:keys.layout
    LayoutKeys(ui, onLayout = list::setLayout)
    val width by list.columnWidth.collectAsState()
    // A routine's details over the page while one is open (its id).
    var routineOpen by rememberSaveable { mutableStateOf<String?>(null) }
    val routineTaps = rememberAreaRoutineTaps((boardState as? ScreenState.Ready)?.model, routines) { routineOpen = it }
    Box(Modifier.fillMaxSize()) {
        AreaBoardPage(
            head, boardState, ui, listState, onOpenList, onOpenTask, onCheck,
            view = AreaViewTaps(list::setLayout, list::setView, list::resetView, list::useForNewLists, width, list::setColumnWidth, list::dragColumnWidth),
            routineTaps = routineTaps,
        )
        if (routines != null) RoutineLayer(routines, ui, routineOpen, { routineOpen = it }, local, all = true)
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
                skip = { r -> if (today.isNotEmpty()) layer.checkin(r.id, today, Taps.skip()) },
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
 * An area laid out as a board (`AreaBoardView.svelte`): its header and the board under it, the
 * area's routines first, then a column per list; View options as a list's, without grouping or a
 * Completed column. Stateless, for previews and screenshots.
 */
// @feature:areas.board
@Composable
fun AreaBoardPage(
    head: PageHead,
    board: ScreenState<AreaBoardModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    /** Its View options; null: none (previews). */
    view: AreaViewTaps? = null,
    /** What its routines do. */
    routineTaps: RoutineTaps = RoutineTaps(),
) {
    val b = (board as? ScreenState.Ready)?.model
    val insetPx = with(LocalDensity.current) { stayingHeight().roundToPx() }
    val options = b?.options
    // A phone's pages, kept here for its jump menu.
    val pager = b?.let { rememberAreaPager(it) }
    // The board went: the View options over it go too.
    LaunchedEffect(options == null) { if (options == null && ui.headerMenu == HeaderMenu.View) ui.headerMenu = null }
    Box(Modifier.fillMaxSize()) {
        Page(
            head,
            ui,
            listState,
            Modifier.testTag(Route.Area.TAG),
            onView = if (options != null && view != null) ({ ui.headerMenu = HeaderMenu.View }) else null,
            more = false,
            margin = false,
            wide = true,
        ) {
            // Nothing until the core's first board: no spinner for the few ms it takes.
            // A board fills the page under its header: its columns scroll on their own.
            if (b != null && pager != null) item(key = "board", contentType = "board") {
                AreaBoard(
                    b, ui, onOpenList, onOpenTask, onCheck,
                    columnWidth = view?.columnWidth,
                    routineTaps = routineTaps,
                    pager = pager,
                    modifier = Modifier.fillParentMaxHeight().layout { m, k ->
                        val h = (k.maxHeight - insetPx).coerceAtLeast(0)
                        val p = m.measure(k.copy(minHeight = h, maxHeight = h))
                        layout(p.width, h) { p.place(0, 0) }
                    },
                )
            }
        }
        if (b != null && pager != null && isPhone()) AreaJump(b, pager, ui, Modifier.align(Alignment.BottomEnd).then(jumpSpot()))
        if (view != null) {
            HeaderCard(open = ui.headerMenu == HeaderMenu.View && options != null, onDismiss = { ui.headerMenu = null }, width = VIEW_CARD_WIDTH, aboveBar = true, side = ui.headSide) {
                val last = options ?: return@HeaderCard
                ViewOptionsCard(
                    last, view.onView, view.onReset, view.onUseForNew, board = true, onLayout = view.onLayout,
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
