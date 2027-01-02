package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.first

/**
 * A board opens on its first column, also when that one comes after the others (the calendars'
 * events, aANPPMy5): a row of columns keeps the one it was on, which left the Schedule out of sight
 * on the left. Until the board is scrolled ([scrolling], or no longer [atStart]: with Animations off
 * a jump is done at once), a new [first] column is gone to ([toStart]); from then on, and Back on
 * the page, the board stays where it is. Not while a card is [held]: the columns under the finger
 * stay.
 */
@Composable
private fun OpensFirst(first: String?, held: Boolean, scrolling: () -> Boolean, atStart: () -> Boolean, toStart: () -> Unit) {
    var moved by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (moved) return@LaunchedEffect
        snapshotFlow(scrolling).first { it }
        moved = true
    }
    val shown = remember { arrayOf(first) }
    SideEffect {
        if (first == shown[0]) return@SideEffect
        shown[0] = first
        // (Where it still is: the new column isn't measured yet.)
        if (!moved && !held && atStart()) toStart()
    }
}

/** [OpensFirst] on a row of columns. */
@Composable
internal fun OpensFirst(state: LazyListState, first: String?, held: Boolean = false) = OpensFirst(
    first,
    held,
    { state.isScrollInProgress },
    { state.firstVisibleItemIndex == 0 && state.firstVisibleItemScrollOffset == 0 },
) { state.requestScrollToItem(0) }

/** [OpensFirst] on a phone's pages. */
@Composable
internal fun OpensFirst(pager: PagerState, first: String?) =
    OpensFirst(first, false, { pager.isScrollInProgress }, { pager.currentPage == 0 }) { pager.requestScrollToPage(0) }
