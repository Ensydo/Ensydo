package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.performScrollToIndex
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Kanban
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A board's cards open their task, and the column in view is where the bottom bar's + adds. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BoardComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private val dropped = mutableListOf<String>()
    private val sent = mutableListOf<String>()
    private val sections = SectionActions(
        rename = { id, name -> sent += "rename $id $name" },
        move = { id, up -> sent += "move $id ${if (up) "up" else "down"}" },
        delete = { id -> sent += "delete $id" },
    )
    private val ui = Chrome()

    private fun page(board: BoardModel = sampleBoard) = rule.setContent {
        EnsydoTheme {
            ListContent(
                ScreenState.Ready(sampleList.copy(board = true)),
                emptySet(),
                ui,
                PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                "route-list",
                rememberLazyListState(),
                { opened += it.id }, { _, _ -> }, {}, {}, {}, {}, {},
                board = ScreenState.Ready(board),
                onDrop = { id, s -> dropped += "$id ${s.part} ${s.before} ${s.end}" },
                sections = sections,
            )
        }
    }

    // @feature:board.open-card
    @Test
    fun tappingACardOpensItsTask() {
        page()
        rule.onNodeWithTag("task-n1").performClick()
        rule.waitForIdle()
        assertEquals(listOf("n1"), opened)
    }

    // @feature:board.add-card
    @Test
    fun theColumnInViewIsWhereANewTaskGoes() {
        page()
        rule.waitForIdle()
        assertEquals("", ui.boardSection)
        rule.onNodeWithTag("board").performScrollToIndex(1)
        rule.waitForIdle()
        assertEquals("s1", ui.boardSection)
    }

    // Held, a card lifts; let go over the next column, the core's drop puts it there, at the top.
    // (On a tablet's width, where the columns stand side by side, so the next one is in reach.)
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun aCardDraggedToAnotherColumnIsDroppedThere() {
        page()
        rule.waitForIdle()
        val board = rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot
        val card = rule.onNodeWithTag("card-n1").fetchSemanticsNode().boundsInRoot
        val start = Offset(card.center.x - board.left, card.top + 20f - board.top)
        rule.onNodeWithTag("board").performTouchInput {
            down(start)
            advanceEventTime(1_000)
            moveTo(start + Offset(4f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertExists()
        rule.onNodeWithTag("board").performTouchInput {
            // One column (320 dp and the 12 dp gap) to the right, at the same height: over its first card's top half.
            moveTo(start + Offset(332f * density, 0f))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("n1 sec:s1 a false"), dropped)
        rule.onNodeWithTag("lifted-n1").assertDoesNotExist()
    }

    // A section's column has the section's ⋯: on a board it moves the column right (and left).
    // @feature:board.columns
    @Test
    fun aColumnsMenuMovesItRight() {
        page()
        rule.onNodeWithTag("board").performScrollToKey("sec:s1")
        rule.onNodeWithTag("section-menu-s1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-menu-sheet").assertExists()
        rule.onNodeWithTag("section-move-up").assertDoesNotExist()
        rule.onNodeWithTag("section-move-down").performClick()
        rule.waitForIdle()
        assertEquals(listOf("move s1 down"), sent)
    }

    // Sorted by title, a card's place in its own column is the sort's: let go there, nothing is dropped.
    // @feature:board.cards
    @Test
    fun onASortedBoardACardMovedInItsOwnColumnDropsNothing() {
        page(sampleBoard.copy(options = sampleBoard.options.copy(sort = "title")))
        rule.waitForIdle()
        val board = rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot
        val card = rule.onNodeWithTag("card-n1").fetchSemanticsNode().boundsInRoot
        val start = Offset(card.center.x - board.left, card.top + 20f - board.top)
        rule.onNodeWithTag("board").performTouchInput {
            down(start)
            advanceEventTime(1_000)
            moveTo(start + Offset(4f, 0f))
            moveTo(start + Offset(4f, 120f * density))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("drop-line").assertDoesNotExist()
        rule.onNodeWithTag("board").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), dropped)
    }

    // A tap isn't a drag: it opens, nothing is dropped.
    // @feature:board.cards
    @Test
    fun aQuickTapDropsNothing() {
        page()
        rule.onNodeWithTag("task-n1").performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), dropped)
    }
}
