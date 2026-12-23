package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Kanban
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list laid out as a board at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots: the columns (No section, a section with a card and its subtasks, an empty one)
 * as white cards on grey, and View options with Layout and Completed.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BoardScreenshotTest {
    private fun capture(name: String, board: BoardModel = sampleBoard, card: Boolean = false, columnWidth: Int? = null) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                val ui = remember { Chrome().also { if (card) it.headerMenu = HeaderMenu.View } }
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(sampleList.copy(board = true, options = sampleList.options.copy(doneMode = board.options.doneMode))),
                        emptySet(),
                        ui,
                        PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        board = ScreenState.Ready(board),
                        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
                        onLayout = {},
                        viewMoreOpen = card,
                        columnWidth = columnWidth,
                        onColumnWidth = {},
                    )
                }
            }
        }

    // @feature:board.columns @feature:board.cards
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("board-light")

    // @feature:board.columns @feature:board.cards
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("board-dark")

    // The list's routines as the board's first column (ZqLVYZTM).
    // @feature:board.habits-column
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun routines() = capture("board-routines-light", sampleBoard.copy(routines = sampleListRoutines))

    // As rows, without cards.
    // @feature:board.columns
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun rows() = capture("board-rows-light", sampleBoard.copy(options = sampleBoard.options.copy(view = sampleBoard.options.view.copy(cards = false))))

    // Cards show their tags only, not the counts.
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun fewerDetails() = capture(
        "board-card-shows-light",
        sampleBoard.copy(
            options = sampleBoard.options.copy(view = sampleBoard.options.view.copy(card = listOf("tags"))),
            // (The same details on both: only the tags show.)
            columns = sampleBoard.columns.take(1).map { c -> c.copy(cards = c.cards.map { it.copy(row = it.row.copy(task = DETAILED)) }) },
        ),
    )

    // View options on a board: Layout, and the Completed column's choice under More.
    // @feature:board.columns @feature:board.completed-column
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun viewOptions() = capture("board-view-options-light", card = true)

    // A tablet's columns take View options' Column width (here 280 dp), its slider under More
    // (a tablet held upright: the card ends above the +, and all of it shows).
    // @feature:board.column-width
    @Test
    @Config(qualifiers = "w900dp-h1200dp-xhdpi")
    fun tabletColumnWidth() = capture("board-tablet-column-width-light", card = true, columnWidth = 280)

    // A wide tablet shows the board's end: + Add section over the Completed column.
    // @feature:board.columns @feature:board.completed-column
    @Test
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    fun tabletBoardEnd() = capture("board-tablet-end-light", columnWidth = 260)
}

/** With a checklist and comments (its counts), and no subtasks. */
private val DETAILED = TaskRow("n1", "Call the landlord", done = false, listId = "work", tags = listOf("home", "calls"), progress = Progress(1, 3), subtasks = Progress(0, 0), comments = 2)
