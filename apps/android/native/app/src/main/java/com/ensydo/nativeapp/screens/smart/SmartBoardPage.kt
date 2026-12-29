package com.ensydo.nativeapp.screens.smart

import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.ui.LocalMixedLists
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.BoardColumns
import com.ensydo.nativeapp.screens.board.BoardJumpMenu
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.board.underHeader
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.list.underHead
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.pageInset

/**
 * A smart view as a board (Today, Upcoming, Anytime, Someday, Assigned, a tag's; Sk7dTdLv): the
 * page's header, the filter chips (Completed: its completed tasks in the columns or not, the web's
 * `showViewDone`), then, filling the page under the header, Today's or Upcoming's calendar events
 * in a box of their own ([BoardSchedule]) and the core's columns drawn by the list board's
 * [BoardColumns], Today's routines first. Nothing is grouped here: the core laid the
 * columns out ([SmartBoardModel]), as wide as its look says on a tablet. [empty] stands in for the columns while there are none.
 * Stateless, so the screenshot test draws it from a fixed model.
 */
// @feature:views.smart-board
@Composable
fun SmartBoardPage(
    state: ScreenState<SmartBoardModel>,
    head: PageHead,
    tag: String,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onShowDone: (Boolean) -> Unit,
    empty: @Composable (SmartBoardModel) -> Unit,
    /** The header's View button (View options). */
    onView: (() -> Unit)? = null,
    routineTaps: RoutineTaps = RoutineTaps(),
    /** The page filter (⋮'s Filter tasks): its field under the title while it's open. */
    pageFilter: PageFilter? = null,
    /** A calendar event's tap above the columns (Today's, Upcoming's): its details. */
    onOpenEvent: (String) -> Unit = {},
    /**
     * A card held and let go in a column (the core's batch `dropColumn`): another one, or a new
     * place in its own. Null: no dragging.
     */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
    /** View options' Column width as it's dragged (a tablet's); null: the board's own, as the core applies it. */
    columnWidth: Int? = null,
    /** The filter chips' taps (Completed's is [onShowDone]: on or off). */
    chips: ChipTaps = ChipTaps(),
) {
    val insetPx = with(LocalDensity.current) { pageInset().roundToPx() }
    // The row of columns, kept here for the jump menu (phones only, as the web's).
    val boardState = rememberLazyListState()
    // The tasks selected: a drag of one of them takes them all.
    val picked = LocalRowSelection.current.picked
    val look = headerLook()
    val filters: (@Composable () -> Unit)? = (state as? ScreenState.Ready)?.model?.takeIf { it.chips.any }?.let { m ->
        { FilterBar(m.chips, ChipTaps(chips.filter, { onShowDone(m.board.options.doneMode == DoneMode.Off) }, chips.onReset, chips.onFilter)) }
    }
    val columns = (state as? ScreenState.Ready)?.model?.board?.let { it.columns.isNotEmpty() || it.routines.isNotEmpty() } == true
    Box(Modifier.fillMaxSize()) {
        Page(
            head,
            ui,
            listState,
            Modifier.testTag(tag),
            flat = look,
            filters = filters.takeIf { look != null },
            onView = onView,
            underHead = pageFilter.underHead(),
            // Its columns keep the room under them themselves (6zRmgfRH).
            bottom = 0.dp.takeIf { columns },
            margin = !columns,
        ) {
            when (state) {
                // No frame from the core yet: a spinner, as a list's (SGDiVQ6Z).
                ScreenState.Loading -> item(key = "loading", contentType = "loading") { PageLoading() }
                ScreenState.Missing, ScreenState.Failed -> Unit
                is ScreenState.Ready -> {
                    val model = state.model
                    // The filter chips, while they have anything to say.
                    // (In the header where it has a look of its own; an empty item then, so the rows' indices stay put.)
                    if (filters != null) item(key = "filter-bar", contentType = "filter-bar") { if (look == null) filters() }
                    if (model.board.columns.isEmpty() && model.board.routines.isEmpty()) {
                        // The day's or the week's events above the words, as the web's.
                        item(key = "schedule", contentType = "schedule") { BoardSchedule(model, onOpenEvent) }
                        item(key = "empty", contentType = "empty") { empty(model) }
                    } else {
                        // A board fills the page under its header: the day's or the week's events
                        // in their box at its top, then its columns; each scrolls on its own. Its
                        // cards show their lists' colours, where the lists ask for it.
                        // @feature:lists.color-on-tasks
                        item(key = "board", contentType = "board") { CompositionLocalProvider(LocalMixedLists provides true) {
                            Column(
                                underHeader(insetPx),
                            ) {
                                BoardSchedule(model, onOpenEvent)
                                BoardColumns(
                                    model.board,
                                    // (No Completed column: shown, completed tasks are in the columns.)
                                    showDone = false,
                                    ui = ui,
                                    onOpenTask = onOpenTask,
                                    onCheck = onCheck,
                                    routineTaps = routineTaps,
                                    state = boardState,
                                    page = listState,
                                    // The board's own width, else this device's (phones page through the columns).
                                    columnWidth = columnWidth ?: model.board.options.columnWidth,
                                    // A card let go in a column: the slot's part is that column's key; a
                                    // selected one takes the others selected along.
                                    onDrop = onDropColumn?.let { drop ->
                                        { id, slot ->
                                            val from = model.board.columns.firstOrNull { c -> c.cards.any { it.id == id } }?.group
                                            val with = if (id in picked) picked.filter { it != id } else emptyList()
                                            if (from != null) drop(ColumnDrop(id, from, slot, model.of, with))
                                        }
                                    },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        } }
                    }
                }
            }
        }
        (state as? ScreenState.Ready)?.model?.board?.takeIf { isPhone() && it.columns.isNotEmpty() }?.let {
            BoardJumpMenu(it, boardState, Modifier.align(Alignment.BottomEnd).then(jumpSpot()), chrome = ui)
        }
    }
}
