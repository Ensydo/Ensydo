package com.ensydo.nativeapp.screens.smart

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.ViewOptionsCard
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.HeaderCard
import com.ensydo.nativeapp.ui.HeaderMenu

/**
 * A smart view's View options (Today, Upcoming, Anytime, Someday; 4jaNp1Lu): the lists' card
 * ([ViewOptionsCard]) from the header's View button, with the groupings and sortings the core
 * offers the view ([options]) and, on Today, the Overdue place ([overdue]). A choice, or Reset
 * (to what the core says, null: the view's defaults), is the view's new config ([onView]),
 * kept on this device. With [onLayout], its Layout too: the view as a list or a board ([board],
 * Sk7dTdLv; Today's Overdue place is the list's only) and, as a board on a tablet, its Column width
 * ([onColumnWidth], the web's slider; xzcBUHPB).
 */
// @feature:views.options
@Composable
fun SmartViewCard(
    ui: Chrome,
    options: ListOptions?,
    onView: (ViewConfig?) -> Unit,
    overdue: Boolean = false,
    board: Boolean = false,
    onLayout: ((String) -> Unit)? = null,
    /** The board's Column width as dragged ([SmartBoardPage]'s); null: the board's own. */
    columnWidth: Int? = null,
    onColumnWidth: ((Int) -> Unit)? = null,
    onColumnWidthDrag: (Int) -> Unit = {},
) {
    // A board's Column width, on a tablet: a phone pages through the columns.
    val phone = isPhone()
    HeaderCard(open = ui.headerMenu == HeaderMenu.View && options != null, onDismiss = { ui.headerMenu = null }, width = VIEW_CARD_WIDTH, aboveBar = true, side = ui.headSide) {
        // (Closing after the model went: the last options it had.)
        val last = remember { arrayOfNulls<ListOptions>(1) }
        if (options != null) last[0] = options
        val shown = last[0] ?: return@HeaderCard
        ViewOptionsCard(
            shown,
            onView,
            onReset = onView,
            onUseForNew = {},
            board = board,
            onLayout = onLayout,
            columnWidth = if (board && !phone) columnWidth ?: shown.columnWidth else null,
            onColumnWidth = onColumnWidth,
            onColumnWidthDrag = onColumnWidthDrag,
            smart = true,
            overdue = overdue && !board,
        )
    }
}

/** The View options card's width, as a list's (the web's `min(22rem, 100vw - 1.5rem)`). */
private val VIEW_CARD_WIDTH = 352.dp
