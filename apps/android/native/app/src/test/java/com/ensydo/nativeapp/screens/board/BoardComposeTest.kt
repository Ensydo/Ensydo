package com.ensydo.nativeapp.screens.board

import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.ui.LocalListDrop
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.filterToOne
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onChildren
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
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
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Kanban
import kotlinx.coroutines.flow.MutableSharedFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A board's cards open their task, and the column in view is where the bottom bar's + adds. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BoardComposeTest : NotesComposeTest() {
    private val store = HeldStore()
    private val opened = mutableListOf<String>()
    private val dropped = mutableListOf<String>()
    private val checked = mutableListOf<String>()
    private val sent = mutableListOf<String>()
    private val added = MutableSharedFlow<String>(extraBufferCapacity = 4)
    private val sections = SectionActions(
        rename = { id, name -> sent += "rename $id $name" },
        move = { id, up -> sent += "move $id ${if (up) "up" else "down"}" },
        delete = { id -> sent += "delete $id" },
        add = { id, before, name -> sent += "add ${id ?: "end"} ${if (before) "left" else "right"} $name" },
        added = added,
    )
    private val ui = Chrome()

    private val widths = mutableListOf<String>()

    private fun page(
        board: BoardModel = sampleBoard,
        list: ListModel = sampleList.copy(board = true),
        columnWidth: Int? = null,
        routineTaps: RoutineTaps = RoutineTaps(),
        boardNow: (() -> BoardModel)? = null,
    ) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalListDrop provides ui.listDrop, LocalWritten provides store::written) {
            ListContent(
                ScreenState.Ready(list),
                emptySet(),
                ui,
                PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                "route-list",
                rememberLazyListState(),
                { opened += it.id }, { t, on -> checked += "${t.id} $on" }, {}, {}, {}, {}, {},
                board = ScreenState.Ready(boardNow?.invoke() ?: board),
                onDrop = { id, s -> dropped += "$id ${s.part} ${s.before} ${s.end}" },
                sections = sections,
                viewMoreOpen = true,
                columnWidth = columnWidth,
                onColumnWidth = { widths += "set $it" },
                onColumnWidthDrag = { widths += "drag $it" },
                routineTaps = routineTaps,
            )
            }
        }
    }

    /** [sampleBoard] with a column between the first and the last (the sample list's sections). */
    private val threeColumns = sampleBoard.copy(
        columns = sampleBoard.columns.dropLast(1) + listOf(
            BoardColumn("sec:s2", "sec:s2", PartHead.Section("s2", "Later"), emptyList(), 0),
            BoardColumn("sec:s3", "sec:s3", PartHead.Section("s3", "Someday", last = true), emptyList(), 0),
        ),
    )

    /** A subtask above it goes (sync) while a tick is still animating: the ticked one is done, not the one in its place. */
    // @feature:tasks.complete
    @Test
    fun aTickOnASubtaskStaysItsOwnWhenTheOneAboveGoes() {
        var board by mutableStateOf(sampleBoard)
        page(boardNow = { board })
        rule.onNodeWithTag("board").performScrollToIndex(1)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("check-a-0").performClick()
        rule.mainClock.advanceTimeBy(60)
        assertEquals(emptyList<String>(), checked)
        rule.runOnUiThread {
            board = sampleBoard.copy(columns = sampleBoard.columns.map { col ->
                col.copy(cards = col.cards.map { card -> card.copy(subtasks = card.subtasks.filter { it.task.id != "a-0" }) })
            })
        }
        rule.mainClock.advanceTimeBy(3_000)
        assertEquals(listOf("a-0 true"), checked)
    }

    // On a phone, the jump menu lists the board's columns: a tap brings one to the middle, and the
    // arrows go to the first and the last column (the web's, on a board).
    // @feature:views.jump-menu
    @Test
    fun theJumpMenuMovesBetweenTheColumns() {
        // (With the list's routines, the first column before the tasks')
        page(threeColumns.copy(routines = sampleListRoutines))
        rule.waitForIdle()
        val board = rule.onNodeWithTag("board").getBoundsInRoot()
        val middle = (board.left + board.right) / 2
        fun bounds(tag: String) = rule.onNodeWithTag(tag).getBoundsInRoot()
        rule.onNodeWithTag("jump-menu-button").performClick()
        // At the first column: the way back is greyed; every task column is there.
        rule.onNodeWithTag("jump-first").assertIsNotEnabled()
        threeColumns.columns.forEach { rule.onNodeWithTag("jump-column-${it.key}").assertExists() }
        rule.onNodeWithTag("jump-column-sec:s2").performClick()
        rule.waitForIdle()
        val later = bounds("column-sec:s2")
        assertEquals("Later in the middle", middle.value, ((later.left + later.right) / 2).value, 2f)
        // Opened again, the column in the middle is the one marked.
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-column-sec:s2").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
        rule.onNodeWithTag("jump-last").performClick()
        rule.waitForIdle()
        val last = threeColumns.columns.last().key
        assertTrue("the last column's end in sight", bounds("column-$last").right <= board.right)
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-last").assertIsNotEnabled()
        rule.onNodeWithTag("jump-first").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-first").assertIsNotEnabled()
    }

    // A tap on a column's row in the jump menu that lands after the column has gone (the board
    // changed under the open menu) does nothing: it doesn't jump to whatever is at its old place.
    // @feature:views.jump-menu
    @Test
    fun theJumpMenuDoesNothingForAColumnThatIsGone() {
        val shown = mutableStateOf(threeColumns)
        page(boardNow = { shown.value })
        rule.waitForIdle()
        val first = threeColumns.columns.first().key
        val before = rule.onNodeWithTag("column-$first").getBoundsInRoot()
        rule.onNodeWithTag("jump-menu-button").performClick()
        val gone = threeColumns.columns.last().key
        val tap = rule.onNodeWithTag("jump-column-$gone").fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        shown.value = threeColumns.copy(columns = threeColumns.columns.dropLast(1))
        rule.waitForIdle()
        rule.runOnIdle { tap() }
        rule.waitForIdle()
        assertEquals("the board stays where it was", before, rule.onNodeWithTag("column-$first").getBoundsInRoot())
    }

    // A slow pull past a quarter of a column turns to the next, a shorter one goes back (B7IuJ8sg).
    // @feature:board.phone-swipe-columns
    @Test
    fun aSlowPullTurnsToTheNextColumnPastAQuarter() {
        page(threeColumns)
        rule.waitForIdle()
        fun pull(part: Float) {
            rule.onNodeWithTag("board").performTouchInput {
                down(Offset(width * 0.7f, height * 0.9f))
                repeat(20) { moveBy(Offset(-width * part / 20, 0f), delayMillis = 40) }
                repeat(10) { moveBy(Offset.Zero, delayMillis = 40) }
                up()
            }
            rule.waitForIdle()
        }
        fun left() = rule.onNodeWithTag("board").getBoundsInRoot().left.value
        fun middle() = rule.onNodeWithTag("board").getBoundsInRoot().let { (it.left + it.right).value / 2 }
        pull(0.15f)
        assertTrue(rule.onNodeWithTag("column-${threeColumns.columns[0].key}").getBoundsInRoot().left.value >= left())
        pull(0.38f)
        val second = rule.onNodeWithTag("column-${threeColumns.columns[1].key}").getBoundsInRoot()
        assertEquals(middle(), (second.left + second.right).value / 2, 2f)
    }

    // A swipe turns one column, however fast; the next swipe the next one (XGaGiSrD).
    // @feature:board.phone-swipe-columns
    @Test
    fun aFastSwipeTurnsOneColumn() {
        val keys = List(8) { "sec:p$it" }
        page(threeColumns.copy(columns = keys.map { threeColumns.columns[1].copy(key = it) }))
        rule.waitForIdle()
        fun swipe(from: Float, to: Float) {
            rule.onNodeWithTag("board").performTouchInput { swipe(Offset(width * from, height * 0.9f), Offset(width * to, height * 0.9f), 80) }
            rule.waitForIdle()
        }
        fun assertInTheMiddle(key: String) {
            val board = rule.onNodeWithTag("board").getBoundsInRoot()
            val column = rule.onNodeWithTag("column-$key").getBoundsInRoot()
            assertEquals(((board.left + board.right) / 2).value, ((column.left + column.right) / 2).value, 2f)
        }
        swipe(0.9f, 0.1f)
        assertInTheMiddle(keys[1])
        swipe(0.8f, 0.2f)
        assertInTheMiddle(keys[2])
        swipe(0.1f, 0.9f)
        assertInTheMiddle(keys[1])
        // A short flick turns it too.
        swipe(0.6f, 0.5f)
        assertInTheMiddle(keys[2])
    }

    // A gentle flick turns one too, from the first column and from one between; a small slow nudge
    // goes back (XGaGiSrD: from Compose's own speed only, a flick had to be hard).
    // @feature:board.phone-swipe-columns
    @Test
    fun aGentleFlickTurnsOneColumnASlowNudgeNone() {
        val keys = List(8) { "sec:p$it" }
        page(threeColumns.copy(columns = keys.map { threeColumns.columns[1].copy(key = it) }))
        rule.waitForIdle()
        fun at() = rule.onNodeWithTag("board").getBoundsInRoot().let { board ->
            val middle = (board.left + board.right) / 2
            keys.indexOfFirst { count("column-$it") > 0 && rule.onNodeWithTag("column-$it").getBoundsInRoot().let { c -> c.left < middle && c.right > middle } }
        }
        fun flick(part: Float, ms: Long): Int {
            rule.onNodeWithTag("board").performTouchInput { flickBy(part, ms) }
            rule.waitForIdle()
            return at()
        }
        assertEquals("a nudge on the first", 0, flick(0.05f, 500))
        assertEquals("short and quick", 1, flick(0.25f, 120))
        assertEquals("a nudge", 1, flick(0.05f, 500))
        assertEquals("a nudge back", 1, flick(-0.05f, 500))
        assertEquals("gentle", 2, flick(0.15f, 200))
        assertEquals("gentler", 3, flick(0.25f, 300))
        assertEquals("back", 2, flick(-0.15f, 200))
        assertEquals("hard", 3, flick(0.6f, 60))
    }

    // Browse slid left offers the board's columns, as a list's sections (B7IuJ8sg).
    // @feature:views.phone-bar-strips
    @Test
    fun theBarsStripGoesToAColumn() {
        page(threeColumns)
        rule.waitForIdle()
        val strip = ui.barSections!!
        assertEquals(threeColumns.columns.map { it.key }, strip.items.map { it.value })
        assertEquals("Later", strip.items.first { it.value == "sec:s2" }.name)
        rule.runOnIdle { strip.go("sec:s2") }
        rule.waitForIdle()
        val board = rule.onNodeWithTag("board").getBoundsInRoot()
        val later = rule.onNodeWithTag("column-sec:s2").getBoundsInRoot()
        assertEquals(((board.left + board.right) / 2).value, ((later.left + later.right) / 2).value, 2f)
    }

    // @feature:board.open-card
    @Test
    fun tappingACardOpensItsTask() {
        page()
        rule.onNodeWithTag("task-n1").performClick()
        rule.waitForIdle()
        assertEquals(listOf("n1"), opened)
    }

    // The list's routines are the board's first column: a tap on a row opens it, its check checks
    // in, Join joins, the heading's + makes one in this list (ZqLVYZTM).
    // (On a tablet's width, where the columns stand side by side.)
    // @feature:board.habits-column
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun aListsRoutinesAreTheBoardsFirstColumn() {
        val taps = mutableListOf<String>()
        page(
            sampleBoard.copy(routines = sampleListRoutines),
            routineTaps = RoutineTaps(
                check = { taps += "check ${it.id}" },
                open = { taps += "open $it" },
                join = { taps += "join $it" },
                add = { taps += "add" },
            ),
        )
        rule.waitForIdle()
        val routines = rule.onNodeWithTag("habits-column").getBoundsInRoot()
        val first = rule.onNodeWithTag("column-none").getBoundsInRoot()
        assertTrue(routines.right <= first.left)
        rule.onAllNodesWithTag("list-habit").assertCountEquals(sampleListRoutines.size)
        rule.onAllNodesWithTag("list-habit")[0].performClick()
        rule.onAllNodesWithTag("habit-check")[0].performClick()
        rule.onNodeWithText("Join").performClick()
        rule.onNodeWithTag("list-habits-add").performClick()
        rule.waitForIdle()
        assertEquals(listOf("open r1", "check r1", "join r5", "add"), taps)
    }

    // On a phone, with the routines' column in view, the bottom bar's + adds to the first tasks' column.
    // @feature:board.habits-column @feature:board.add-card
    @Test
    fun withTheRoutinesInViewANewTaskGoesToTheFirstTasksColumn() {
        page(sampleBoard.copy(routines = sampleListRoutines))
        rule.waitForIdle()
        rule.onNodeWithTag("habits-column").assertExists()
        assertEquals("", ui.boardSection)
    }

    // Without routines (none, or the filter's Types hides them), there's no such column.
    // @feature:board.habits-column
    @Test
    fun withoutRoutinesTheBoardHasNoRoutinesColumn() {
        page()
        rule.onNodeWithTag("habits-column").assertDoesNotExist()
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
        dragToTheNextColumn()
        // (No new board comes here: a moment after the store answered, the copy goes.)
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertDoesNotExist()
    }

    /** A store that takes 3 seconds to write the drop: the card stays where it was let go until the board has it there (8nq2R9Xq). */
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun aDroppedCardStaysUntilASlowStoreHasIt() {
        store.hold()
        var board by mutableStateOf(sampleBoard)
        page(boardNow = { board })
        dragToTheNextColumn()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertExists()
        store.answer()
        val card = sampleBoard.columns.flatMap { it.cards }.single { it.id == "n1" }
        board = sampleBoard.copy(
            columns = sampleBoard.columns.map { col -> col.copy(cards = (if (col.part == "sec:s1") listOf(card) else emptyList()) + col.cards.filter { it.id != "n1" }) },
        )
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertDoesNotExist()
        assertEquals(rule.onNodeWithTag("card-a").getBoundsInRoot().left, rule.onNodeWithTag("card-n1").getBoundsInRoot().left)
    }

    /** A change from before the drop comes back first: the card stays where it was let go, it doesn't go back for a moment (muhl3Ke8). */
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun aDroppedCardStaysWhileAnEarlierChangesBoardComes() {
        store.hold()
        var board by mutableStateOf(sampleBoard)
        page(boardNow = { board })
        dragToTheNextColumn()
        val card = sampleBoard.columns.flatMap { it.cards }.single { it.id == "n1" }
        // Another card got a new title, and one was added over where the card came from.
        val added = card.copy(row = card.row.copy(task = card.row.task.copy(id = "n0", title = "Buy stamps")))
        board = sampleBoard.copy(
            columns = sampleBoard.columns.map { col ->
                col.copy(
                    cards = (if (col.key == "none") listOf(added) else emptyList()) +
                        col.cards.map { c -> if (c.id == "b") c.copy(row = c.row.copy(task = c.row.task.copy(title = "Book the train"))) else c },
                )
            },
        )
        rule.waitForIdle()
        rule.onNodeWithText("Book the train").assertExists()
        rule.onNodeWithTag("lifted-n1").assertExists()
        store.answer()
        board = board.copy(
            columns = board.columns.map { col -> col.copy(cards = (if (col.part == "sec:s1") listOf(card) else emptyList()) + col.cards.filter { it.id != "n1" }) },
        )
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertDoesNotExist()
    }

    /** Meanwhile it lies on its column, which may move sideways and scroll, and it's only a picture: a tap does nothing, TalkBack reads the card once (8nq2R9Xq). */
    // @feature:board.cards
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun aDroppedCardMovesWithItsColumnAndIsOnlyAPicture() {
        store.hold()
        val long = (1..30).map { sampleBoard.columns[1].cards.last().let { c -> c.copy(row = c.row.copy(task = c.row.task.copy(id = "x$it", title = "Card $it"))) } }
        page(threeColumns.copy(columns = threeColumns.columns.map { if (it.key == "sec:s1") it.copy(cards = it.cards + long) else it }))
        dragToTheNextColumn()
        rule.onAllNodesWithText("Call the landlord").assertCountEquals(1)
        rule.onNodeWithTag("lifted-n1").performTouchInput {
            click(Offset(20f * density, 20f * density))
            click(center)
        }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), checked + opened)

        fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().let { it.positionInRoot }
        val card = bounds("card-b")
        val apart = bounds("lifted-n1") - card
        rule.onNodeWithTag("board").performSemanticsAction(SemanticsActions.ScrollBy) { it(90f, 0f) }
        rule.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("column-sec:s1"))).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 60f) }
        rule.waitForIdle()
        val now = bounds("card-b")
        assertTrue("the column moved: $card to $now", now.x < card.x - 30 && now.y < card.y - 30)
        assertEquals(apart.x, (bounds("lifted-n1") - now).x, 1.5f)
        assertEquals(apart.y, (bounds("lifted-n1") - now).y, 1.5f)

        // Its place scrolled out of sight, nothing of it is left over the board to take a touch.
        fun scroll(by: Float) {
            rule.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("column-sec:s1"))).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            rule.waitForIdle()
        }
        scroll(5_000f)
        rule.onNodeWithTag("lifted-n1").assertDoesNotExist()
        scroll(-5_000f)
        rule.onNodeWithTag("lifted-n1").assertExists()
    }

    /** Holds the card n1 and lets it go one column to the right. */
    private fun dragToTheNextColumn() {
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
    }

    // Let go over the Completed column, a card is checked off, not moved.
    // @feature:board.completed-column
    @Test
    @Config(qualifiers = "w1600dp-h915dp-xhdpi")
    fun aCardDraggedToCompletedIsCheckedOff() {
        val quick = mutableListOf<String>()
        ui.listDrop.onQuick = { id, option -> quick += "$id $option" }
        page()
        rule.waitForIdle()
        fun box(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
        val board = box("board")
        val card = box("card-n1")
        val start = Offset(card.center.x - board.left, card.top + 20f - board.top)
        rule.onNodeWithTag("board").performTouchInput {
            down(start)
            advanceEventTime(1_000)
            moveTo(start + Offset(4f, 0f))
        }
        rule.waitForIdle()
        val done = box("column-done")
        rule.onNodeWithTag("board").performTouchInput {
            moveTo(Offset(done.left + 40f - board.left, start.y))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("n1 done"), quick)
        assertEquals(emptyList<String>(), dropped)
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

    // A column's ⋯ adds a section left or right of it; the one the core made opens for renaming,
    // its default name selected to type over (the web's `section_add_left`, ZqLVYZTM).
    // @feature:board.columns
    @Test
    fun aColumnsMenuAddsASectionBesideItAndOpensItForRenaming() {
        page(threeColumns)
        rule.onNodeWithTag("board").performScrollToKey("sec:s1")
        rule.onNodeWithTag("section-menu-s1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-add-left").assertExists()
        rule.onNodeWithTag("section-add-right").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-menu-sheet").assertDoesNotExist()
        assertEquals(listOf("add s1 right Add section"), sent)
        // (the core's new section: here the sample's s2)
        added.tryEmit("s2")
        rule.waitForIdle()
        rule.onNodeWithTag("board").performScrollToKey("sec:s2")
        rule.onNodeWithTag("section-name-field").assertExists()
        rule.onNodeWithTag("section-name-field").performTextReplacement("Review")
        rule.onNodeWithTag("section-name-field").performImeAction()
        rule.waitForIdle()
        assertEquals(listOf("add s1 right Add section", "rename s2 Review"), sent)
    }

    // The board's last column starts with + Add section: a new section at the end, opened for
    // renaming once the core has made it (the web's `board-end`).
    // @feature:board.columns
    @Test
    fun theBoardsEndAddsASectionAtTheEndAndOpensItForRenaming() {
        page(threeColumns)
        rule.onNodeWithTag("board").performScrollToKey("end")
        rule.onNodeWithTag("board-add-section").performClick()
        rule.waitForIdle()
        assertEquals(listOf("add end right Add section"), sent)
        added.tryEmit("s3")
        rule.waitForIdle()
        rule.onNodeWithTag("board").performScrollToKey("sec:s3")
        rule.onNodeWithTag("section-name-field").performTextReplacement("Done soon")
        rule.onNodeWithTag("section-name-field").performImeAction()
        rule.waitForIdle()
        assertEquals(listOf("add end right Add section", "rename s3 Done soon"), sent)
    }

    // The Inbox (the core's `canAddSection` false) gets no + Add section, nor Add section left or
    // right in a column's ⋯.
    // @feature:board.columns
    @Test
    fun theInboxsBoardHasNoAddSection() {
        page(threeColumns, sampleList.copy(board = true, inbox = true, canAddSection = false))
        rule.onNodeWithTag("board").performScrollToKey("sec:s1")
        rule.onNodeWithTag("section-menu-s1").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-menu-sheet").assertExists()
        rule.onNodeWithTag("section-add-left").assertDoesNotExist()
        rule.onNodeWithTag("section-add-right").assertDoesNotExist()
        // (no end column either: the Completed column is off on a phone, and there's nothing to add)
        rule.onNodeWithTag("board-end").assertDoesNotExist()
    }

    // A section made elsewhere (no Add asked for here) doesn't open for renaming.
    // @feature:board.columns
    @Test
    fun aSectionThisPageDidntAddStaysClosed() {
        page(threeColumns)
        added.tryEmit("s2")
        rule.waitForIdle()
        rule.onNodeWithTag("board").performScrollToKey("sec:s2")
        rule.onNodeWithTag("section-name-field").assertDoesNotExist()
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

    // A move's Show on a board: its column comes to the middle and scrolls to the card, which flashes.
    // @feature:tasks.undo
    @Test
    fun aTaskShownOnABoardBringsItsColumnAndItsCard() {
        val cards = (1..40).map { sampleBoard.columns[0].cards[0].let { c -> c.copy(row = c.row.copy(task = c.row.task.copy(id = "k$it", title = "Card $it"))) } }
        page(threeColumns.copy(columns = threeColumns.columns.dropLast(1) + threeColumns.columns.last().copy(cards = cards, count = cards.size)))
        rule.waitForIdle()
        rule.onNodeWithText("Card 39").assertDoesNotExist()
        ui.reveal = "k39"
        rule.waitForIdle()
        val board = rule.onNodeWithTag("board").getBoundsInRoot()
        val card = rule.onNodeWithText("Card 39").getBoundsInRoot()
        assertTrue("in sight", card.left >= board.left && card.right <= board.right && card.top >= board.top && card.bottom <= board.bottom)
        assertEquals("k39", ui.flash?.first)
        assertEquals(null, ui.reveal)
    }
}

/** A finger to the left over [part] of the width (to the right below 0) in [ms], up on its way. */
internal fun TouchInjectionScope.flickBy(part: Float, ms: Long) {
    val moves = (ms / 10).toInt()
    down(Offset(width * (if (part > 0) 0.8f else 0.2f), height * 0.9f))
    repeat(moves) { moveBy(Offset(-width * part / moves, 0f), delayMillis = 10) }
    up()
}
