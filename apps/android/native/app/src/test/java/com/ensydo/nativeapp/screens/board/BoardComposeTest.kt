package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.filterToOne
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onChildren
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.performScrollToIndex
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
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

    private val widths = mutableListOf<String>()

    private fun page(board: BoardModel = sampleBoard, list: ListModel = sampleList.copy(board = true), columnWidth: Int? = null) = rule.setContent {
        EnsydoTheme {
            ListContent(
                ScreenState.Ready(list),
                emptySet(),
                ui,
                PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                "route-list",
                rememberLazyListState(),
                { opened += it.id }, { _, _ -> }, {}, {}, {}, {}, {},
                board = ScreenState.Ready(board),
                onDrop = { id, s -> dropped += "$id ${s.part} ${s.before} ${s.end}" },
                sections = sections,
                viewMoreOpen = true,
                columnWidth = columnWidth,
                onColumnWidth = { widths += "set $it" },
                onColumnWidthDrag = { widths += "drag $it" },
            )
        }
    }

    /** [sampleBoard] with a column between the first and the last (the sample list's sections). */
    private val threeColumns = sampleBoard.copy(
        columns = sampleBoard.columns.dropLast(1) + listOf(
            BoardColumn("sec:s2", "sec:s2", PartHead.Section("s2", "Later"), emptyList(), 0),
            BoardColumn("sec:s3", "sec:s3", PartHead.Section("s3", "Someday", last = true), emptyList(), 0),
        ),
    )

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
        rule.onNodeWithTag("section-move-left").assertDoesNotExist()
        rule.onNodeWithTag("section-move-up").assertDoesNotExist()
        rule.onNodeWithTag("section-move-right").performClick()
        rule.waitForIdle()
        assertEquals(listOf("move s1 down"), sent)
    }

    // A column between two others moves left as well as right.
    // @feature:board.columns
    @Test
    fun aMiddleColumnsMenuMovesItLeft() {
        page(threeColumns)
        rule.onNodeWithTag("board").performScrollToKey("sec:s2")
        rule.onNodeWithTag("section-menu-s2").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-move-right").assertExists()
        rule.onNodeWithTag("section-move-left").performClick()
        rule.waitForIdle()
        assertEquals(listOf("move s2 up"), sent)
    }

    // Rename edits the column's name in its own heading.
    // @feature:board.columns
    @Test
    fun aColumnIsRenamedInItsHeading() {
        page()
        rule.onNodeWithTag("board").performScrollToKey("sec:s1")
        rule.onNodeWithTag("section-menu-s1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-rename").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-name-field").performTextReplacement("Now")
        rule.onNodeWithTag("section-name-field").performImeAction()
        rule.waitForIdle()
        rule.onNodeWithTag("section-name-field").assertDoesNotExist()
        assertEquals(listOf("rename s1 Now"), sent)
    }

    // On a tablet a column's ⋯ drops its menu down from the ⋯, no sheet.
    // @feature:board.columns
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun onATabletAColumnsMenuDropsDown() {
        page(threeColumns)
        rule.onNodeWithTag("section-menu-s1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-menu-dropdown").assertExists()
        rule.onNodeWithTag("section-menu-sheet").assertDoesNotExist()
        rule.onNodeWithTag("section-move-right").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-menu-dropdown").assertDoesNotExist()
        assertEquals(listOf("move s1 down"), sent)
    }

    // View options' Column width shows the core's width in px; the slider's drag only moves the
    // columns and its end keeps the width; a board's own width is named among what changed.
    // @feature:board.column-width
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun theColumnWidthSliderKeepsItsValueOnceTheDragEnds() {
        val list = sampleList.copy(board = true, options = sampleList.options.copy(columnWidth = 280, changed = listOf("columnWidth")))
        ui.headerMenu = HeaderMenu.View
        page(list = list)
        rule.waitForIdle()
        rule.onNodeWithText("Column width · 280 px").assertExists()
        rule.onNodeWithTag("view-defaults").onChildren().filterToOne(hasText("Column width", substring = true)).assertExists()
        rule.onNodeWithTag("view-column-width").performSemanticsAction(SemanticsActions.SetProgress) { it(400f) }
        rule.waitForIdle()
        assertEquals(listOf("drag 400", "set 400"), widths)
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
