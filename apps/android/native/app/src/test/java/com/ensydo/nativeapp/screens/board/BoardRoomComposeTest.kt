package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.toSize
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.area.AreaBoardPage
import com.ensydo.nativeapp.screens.area.sampleAreaBoard
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Kanban
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A board on a phone uses its whole page: cards run on under the bar, as a list page's rows, and stay where they were (XGaGiSrD). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BoardRoomComposeTest : NotesComposeTest() {
    private val ui = Chrome()
    private lateinit var page: LazyListState

    /** [sampleBoard], its first column longer than the screen. */
    private val long = sampleBoard.columns.first().let { first ->
        val card = first.cards.first()
        val cards = List(40) { i -> card.copy(row = card.row.copy(task = card.row.task.copy(id = "x$i", title = "Card $i"))) }
        sampleBoard.copy(columns = listOf(first.copy(cards = cards, count = 40)) + sampleBoard.columns.drop(1))
    }

    @androidx.compose.runtime.Composable
    private fun Board(board: BoardModel) = EnsydoTheme {
        page = rememberLazyListState()
        ListContent(
            ScreenState.Ready(sampleList.copy(board = true)), emptySet(), ui,
            PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground), "route-list", page,
            {}, { _, _ -> }, {}, {}, {}, {}, {},
            board = ScreenState.Ready(board),
            onDrop = { _, _ -> },
        )
    }

    @androidx.compose.runtime.Composable
    private fun Area() = EnsydoTheme {
        page = rememberLazyListState()
        AreaBoardPage(
            PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
            ScreenState.Ready(sampleAreaBoard), ui, page, {}, {}, { _, _ -> },
        )
    }

    private fun at(node: SemanticsNodeInteraction): Rect = node.fetchSemanticsNode().let { Rect(it.positionInRoot, it.size.toSize()) }
    private fun at(tag: String) = at(rule.onNodeWithTag(tag, useUnmergedTree = true))
    private fun cardsOf(column: String) = rule.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag(column)))

    /** The page's header folded: the board fills the screen. */
    private fun fold() {
        rule.runOnIdle { runBlocking { page.scrollToItem(100) } }
        rule.waitForIdle()
    }

    // @feature:board.cards
    @Test
    fun aLongColumnsCardsRunOnUnderTheBar() {
        rule.setContent { Board(long) }
        fold()
        assertEquals("to the page's bottom", at("tasks").bottom, at(cardsOf("column-none")).bottom, 1.5f)
    }

    // @feature:board.habits-column
    @Test
    fun soDoTheRoutines() {
        val many = List(30) { i -> sampleListRoutines.first().copy(id = "r$i") }
        rule.setContent { Board(sampleBoard.copy(routines = many)) }
        fold()
        assertEquals(at("tasks").bottom, at(cardsOf("habits-column")).bottom, 1.5f)
    }

    // The area's board starts right under its header and ends with the page, which scrolls no further.
    // @feature:areas.board
    @Test
    fun anAreasBoardFillsItsPageAndNoMore() {
        rule.setContent { Area() }
        rule.waitForIdle()
        val top = at("board").top
        val column = at("area-column-site")
        assertEquals("no room over the columns", top, column.top, 1.5f)
        fold()
        assertEquals("the board ends with the page", at("tasks").bottom, at("board").bottom, 1.5f)
        assertEquals("and so do its columns", at("tasks").bottom, at("area-column-site").bottom, 1.5f)
    }

    // Held just over the bar, a card scrolls its column, the page's header folded or not.
    // @feature:board.cards
    @Test
    fun aCardHeldOverTheBarScrollsItsColumn() {
        rule.setContent { Board(long) }
        rule.waitForIdle()
        val board = at("board")
        val card = at("card-x1")
        val bar = (915 - 96) * rule.density.density
        rule.onNodeWithTag("board").performTouchInput {
            down(Offset(card.center.x - board.left, card.center.y - board.top))
            advanceEventTime(1_000)
            moveBy(Offset(4f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-x1").assertExists()
        rule.onNodeWithTag("board").performTouchInput { moveTo(Offset(card.center.x - board.left, bar - 20 * density - board.top)) }
        rule.waitForIdle()
        rule.onNodeWithTag("card-x0", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("board").performTouchInput { cancel() }
    }

    // Another page, or Android closing the app: the column is where it was.
    // @feature:board.cards
    @Test
    fun aColumnKeepsItsPlace() {
        val again = StateRestorationTester(rule)
        again.setContent { Board(long) }
        cardsOf("column-none").performScrollToIndex(20)
        rule.waitForIdle()
        val before = at("card-x20").top
        again.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        assertEquals(before, at("card-x20").top, 1.5f)
    }

    // Off to the last column and back: the same.
    // @feature:board.cards
    @Test
    fun aColumnKeepsItsPlaceWhileTheOthersAreLookedAt() {
        rule.setContent { Board(long) }
        cardsOf("column-none").performScrollToIndex(20)
        val before = at("card-x20").top
        rule.onNodeWithTag("board").performSemanticsAction(SemanticsActions.ScrollBy) { it(9_000f, 0f) }
        rule.waitForIdle()
        rule.onNodeWithTag("card-x20").assertDoesNotExist()
        rule.onNodeWithTag("board").performSemanticsAction(SemanticsActions.ScrollBy) { it(-9_000f, 0f) }
        rule.waitForIdle()
        assertEquals(before, at("card-x20").top, 1.5f)
    }
}
