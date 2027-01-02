package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.onboarding.TodayEmpty
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import com.ensydo.nativeapp.screens.smart.SmartBoardModel
import com.ensydo.nativeapp.screens.smart.SmartBoardPage
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.LucidePaths

/** Today as a board (Sk7dTdLv): its header, the Completed chip and the core's columns, its routines first. */
// @feature:views.smart-board
@Composable
fun TodayBoard(
    state: ScreenState<SmartBoardModel>,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onShowDone: (Boolean) -> Unit,
    routineTaps: RoutineTaps = RoutineTaps(),
    pageFilter: PageFilter? = null,
    listState: LazyListState = rememberLazyListState(),
    /** A calendar event's tap (the day's, above the columns): its details. */
    onOpenEvent: (String) -> Unit = {},
    /** A card let go in another column (the core's batch `dropColumn`). */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
    /** View options' Column width as it's dragged; null: the board's own. */
    columnWidth: Int? = null,
    /** The filter chips' taps. */
    chips: ChipTaps = ChipTaps(),
) {
    val c = LocalColors.current
    val today = (state as? ScreenState.Ready)?.model?.today
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.view("today"), subtitle = longDate(today))
    SmartBoardPage(
        state, head, Route.Today.tag, ui, listState, onOpenTask, onCheck, onShowDone,
        // Done for the day once something was checked off today (the web's SmartEmpty).
        empty = { m -> TodayEmpty(m.doneCount > 0, ui.newTask) },
        onView = { ui.headerMenu = HeaderMenu.View },
        routineTaps = routineTaps,
        pageFilter = pageFilter,
        onOpenEvent = onOpenEvent,
        onDropColumn = onDropColumn,
        columnWidth = columnWidth,
        chips = chips,
        todayIcon = LucidePaths.CalendarCheck,
    )
}
