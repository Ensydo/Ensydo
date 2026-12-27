package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.ui.BELOW_FILTERS
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SUNK_CORNER
import com.ensydo.nativeapp.ui.TUCK
import com.ensydo.nativeapp.ui.lucide.Kanban
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Where a list's board sits in its page. */
class BoardPlacementComposeTest : NotesComposeTest() {
    /**
     * The columns start right under the filters, and the board ends at the page's bottom: no room
     * above or below them (the board's height, under the page's, was centred in it: 6zRmgfRH).
     */
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun the_board_starts_under_the_filters_and_ends_at_the_page_s_bottom() {
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(sampleList.copy(board = true)),
                        emptySet(),
                        remember { Chrome() },
                        PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        board = ScreenState.Ready(sampleBoard),
                        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
                        onLayout = {},
                        viewMoreOpen = false,
                        columnWidth = null,
                        onColumnWidth = {},
                    )
                }
            }
        }
        val filters = rule.onNodeWithTag("filter-bar", useUnmergedTree = true).getBoundsInRoot()
        val board = rule.onNodeWithTag("board", useUnmergedTree = true).getBoundsInRoot()
        val page = rule.onNodeWithTag("tasks", useUnmergedTree = true).getBoundsInRoot()
        // Right under the header that holds the filters: only its room for the page's round top edge between them.
        val edge = BELOW_FILTERS + SUNK_CORNER - TUCK
        assertTrue(board.top >= filters.bottom - 0.5.dp && board.top <= filters.bottom + edge + 0.5.dp)
        // Its columns run down the page and stay in it.
        assertTrue(board.bottom <= page.bottom + 0.5.dp && board.bottom > page.bottom - 100.dp)
        assertTrue(board.top < page.top + 200.dp)
    }
}
