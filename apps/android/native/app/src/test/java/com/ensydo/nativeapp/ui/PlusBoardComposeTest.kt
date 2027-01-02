package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.toSize
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.area.AreaBoardModel
import com.ensydo.nativeapp.screens.area.AreaBoardPage
import com.ensydo.nativeapp.screens.area.sampleAreaBoard
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.board.BoardColumns
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.board.sampleBoard
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.screens.today.TodayEvent
import com.ensydo.nativeapp.screens.today.TodayEvents
import com.ensydo.nativeapp.screens.upcoming.ScheduleDay
import com.ensydo.nativeapp.ui.lucide.Kanban
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** + dragged over a board: each column takes it by its own cards, and at the board's side the board turns. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PlusBoardComposeTest : NotesComposeTest() {
    private val ui = Chrome()
    private lateinit var page: LazyListState
    private var routine: RoutineEditing? = null
    private val px get() = rule.density.density

    private fun list(board: BoardModel, inbox: Boolean = false) = list({ board }, inbox)

    private fun list(board: () -> BoardModel, inbox: Boolean = false) = show(if (inbox) Route.Inbox else Route.List("work")) {
        ListContent(
            ScreenState.Ready(sampleList.copy(board = true, inbox = inbox)), emptySet(), ui,
            PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground), "route-list", page,
            {}, { _, _ -> }, {}, {}, {}, {}, {},
            board = ScreenState.Ready(board()),
            onDrop = { _, _ -> },
        )
    }

    private fun area(area: AreaBoardModel = sampleAreaBoard) = show(Route.Area("work")) {
        AreaBoardPage(PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground), ScreenState.Ready(area), ui, page, {}, {}, { _, _ -> })
    }

    private fun show(route: Route, content: @androidx.compose.runtime.Composable () -> Unit) {
        ui.plusDropsOn(route)
        ui.openRoutineEditor = { routine = it }
        rule.setContent { EnsydoTheme { page = rememberLazyListState(); Box { content() } } }
        rule.waitForIdle()
    }

    private fun at(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().let { Rect(it.positionInRoot, it.size.toSize()) }
    private fun routine(i: Int) = rule.onAllNodesWithTag("list-habit", useUnmergedTree = true)[i].fetchSemanticsNode().let { Rect(it.positionInRoot, it.size.toSize()) }
    private fun top(column: String) =
        rule.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag(column))).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    /** + from its place at the bottom's right to [p]. */
    private fun aim(p: Offset) {
        val home = Rect(Offset(340 * px, 830 * px), androidx.compose.ui.geometry.Size(56 * px, 56 * px))
        rule.runOnUiThread { for (to in listOf(Offset(home.center.x, 600 * px), p)) ui.plusTo(to - home.center, home, home.center, px) }
    }

    private fun drop(p: Offset): CardRequest? {
        aim(p)
        rule.waitForIdle()
        rule.runOnUiThread { ui.plusLetGo() }
        rule.waitForIdle()
        return ui.card
    }

    private fun long(n: Int = 40) = sampleBoard.columns.first().let { first ->
        val card = first.cards.first()
        sampleBoard.copy(columns = listOf(first.copy(cards = List(n) { i -> card.copy(row = card.row.copy(task = card.row.task.copy(id = "x$i"))) })) + sampleBoard.columns.drop(1))
    }

    // The column under the finger, not the one in the middle; its cards part, the others stay.
    // @feature:tasks.add-drag-plus
    @Test
    fun theColumnUnderTheFingerTakesItBetweenItsCards() {
        list(sampleBoard)
        val (a, b) = at("card-a") to at("card-b")
        val still = at("card-n1")
        val card = drop(Offset(a.left + 20 * px, (a.bottom + b.top) / 2f))
        // (Below a's subtasks is above b, too.)
        assertTrue("${card?.beside}", card?.beside == Beside("a", before = false, PlusGroup("all")) || card?.beside == Beside("b", before = true, PlusGroup("all")))
        assertTrue("its cards part", ui.plusColumns.getValue("sec:s1").open)
        assertFalse("the others don't", ui.plusColumns.getValue("none").open)
        assertEquals(still, at("card-n1"))
        val gap = ui.place!!.let { ui.plusColumns.getValue("sec:s1").rect(ui, it)!! }
        assertEquals("the room opens in the middle of the gap", (a.bottom + b.top) / 2f + 26 * px, gap.center.y, 1.5f)
        assertEquals("as wide as the cards", a.left, gap.left, 1.5f)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun aboveTheFirstCardToo() {
        list(sampleBoard)
        val n = at("card-n1")
        assertEquals(Beside("n1", before = true, PlusGroup("all")), drop(Offset(n.center.x, n.top))?.beside)
    }

    // @feature:tasks.add-drag-plus
    @Test
    @Config(qualifiers = "w1200dp-h800dp-mdpi")
    fun anEmptySectionTakesItWhereverInItsColumn() {
        list(sampleBoard)
        val column = at("column-sec:s2")
        val card = drop(Offset(column.center.x, 500f))
        assertEquals("s2", card?.section)
        assertNull(card?.beside)
    }

    // On a board by priority, day or tag the card's column says what the new task gets.
    // @feature:tasks.add-drag-plus
    @Test
    fun aGroupsColumnTakesItIntoItsGroup() {
        val urgent = PartHead.Group("priority", null, 0, 3, null, null)
        list(sampleBoard.copy(options = sampleBoard.options.copy(group = "priority"), columns = listOf(sampleBoard.columns[1].copy(key = "p", part = null, head = urgent))))
        val b = at("card-b")
        assertEquals(PlusGroup("priority", priority = 3), drop(Offset(b.center.x, b.bottom))?.beside?.group)
    }

    // A day with calendar events and no task: below them, into that day. Over the events of a day with tasks: above its first.
    // @feature:calendars.events-in-today @feature:tasks.add-drag-plus
    @Test
    fun aDayOfEventsTakesItIntoThatDay() {
        val event = TodayEvent("e", "Lunch", "blue", false, null, 0L, false, EventTime.Between(720, 780))
        val day = PartHead.Group("day", "2026-12-17", 2, 0, null, null)
        val column = sampleBoard.columns[1].copy(key = "d", part = null, head = day, events = ScheduleDay("2026-12-17", 2, TodayEvents(emptyList(), listOf(event), null)))
        fun board(c: BoardColumn) = sampleBoard.copy(options = sampleBoard.options.copy(group = "due"), columns = listOf(c))
        var shown by mutableStateOf(board(column.copy(cards = emptyList())))
        list({ shown })
        val e = at("event-2026-12-17/e")
        val group = PlusGroup("day", date = "2026-12-17")
        assertEquals(Beside(null, before = false, group), drop(e.center)?.beside)
        rule.runOnUiThread { ui.card = null; ui.plusEnd(); shown = board(column) }
        rule.waitForIdle()
        assertEquals(Beside(column.cards.first().id, before = true, group), drop(at("event-2026-12-17/e").center)?.beside)
    }

    // @feature:board.habits-column @feature:tasks.add-drag-plus
    @Test
    fun theRoutinesColumnMakesARoutineThere() {
        list(sampleBoard.copy(routines = sampleListRoutines))
        val r3 = routine(2)
        assertNull(drop(Offset(r3.center.x, r3.top)))
        assertEquals(RoutineEditing.New(spot = RoutineSpot.Beside("r3", before = true)), routine)
    }

    // As its list page: the Inbox has no routines of its own to put one among.
    // @feature:board.habits-column
    @Test
    fun notInTheInbox() {
        list(sampleBoard.copy(routines = sampleListRoutines), inbox = true)
        val r3 = routine(2)
        aim(Offset(r3.center.x, r3.top))
        assertNull(ui.plus.drop)
    }

    // Today's: the user's own, never below a done one.
    // @feature:habits.today-strip @feature:tasks.add-drag-plus
    @Test
    fun todaysRoutinesColumnMakesTheUsersOwn() {
        show(Route.Today) { BoardColumns(sampleBoard.copy(id = "", routines = sampleTodayRoutines), false, ui, {}, { _, _ -> }, routineTaps = RoutineTaps(add = {})) }
        drop(at("habits-column").let { Offset(it.center.x, 600 * px) })
        assertEquals(RoutineEditing.New(spot = RoutineSpot.Beside("r3", before = false, category = "")), routine)
    }

    // An area's board: the empty section of the list under the finger, not of the area.
    // @feature:areas.board @feature:tasks.add-drag-plus
    @Test
    fun anAreasListTakesItInItsEmptySection() {
        area()
        val later = at("area-section-site-sec:x")
        val card = drop(Offset(later.center.x, later.bottom))
        assertEquals("x" to "site", card?.section to card?.list)
        // Its card says that list from the start, before a title is typed.
        assertEquals("site", card?.listOn(Route.Area("work"), "work", "inbox"))
    }

    // @feature:areas.board @feature:tasks.add-drag-plus
    @Test
    @Config(qualifiers = "w1200dp-h800dp-mdpi")
    fun anAreasEmptyListTakesItAndItsCardsDo() {
        area(sampleAreaBoard.copy(columns = sampleAreaBoard.columns.map { l -> if (l.id == "ops") l.copy(parts = l.parts.map { it.copy(cards = emptyList()) }, more = 0) else l }))
        val ops = at("area-column-ops")
        val card = drop(Offset(ops.center.x, 500f))
        assertEquals("" to "ops", card?.section to card?.list)
        val m = at("card-c")
        assertEquals(Beside("c", before = true, PlusGroup("all")), drop(Offset(m.center.x, m.top + 2f))?.beside)
    }

    /** How far [column]'s middle is from the screen's, dp. */
    private fun off(column: String) = at(column).let { (it.center.x - 206 * px) / px }

    /** + held at the right side turns one column, rests, then the next. */
    private fun turns(first: String, second: String) {
        rule.mainClock.autoAdvance = false
        aim(Offset(408 * px, 400 * px))
        rule.mainClock.advanceTimeBy(300)
        assertTrue("not at once", off(first) > 100f)
        // (The dwell, the turn, and not yet the next.)
        var frames = 0
        while (kotlin.math.abs(off(first)) > 1f && frames++ < 120) rule.mainClock.advanceTimeByFrame()
        assertEquals("one column on", 0f, off(first), 1f)
        rule.mainClock.advanceTimeBy(300)
        assertEquals("it rests there", 0f, off(first), 1f)
        rule.mainClock.advanceTimeBy(1_500)
        assertTrue("then the next", off(second) < 60f)
        // Let go: nothing more.
        rule.runOnUiThread { ui.plusEnd() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    // @feature:board.columns @feature:tasks.add-drag-plus
    @Test
    fun heldAtTheSideItTurnsTheBoardAColumnAtATime() {
        list(sampleBoard)
        turns("column-sec:s1", "column-sec:s2")
    }

    // @feature:areas.board @feature:tasks.add-drag-plus
    @Test
    fun andAnAreasBoard() {
        area(sampleAreaBoard.copy(columns = sampleAreaBoard.columns + sampleAreaBoard.columns[1].copy(id = "third", name = "Third")))
        turns("area-column-ops", "area-column-third")
    }

    // A turn begun ends, + let go or not: the board never rests between two columns.
    // @feature:board.columns @feature:tasks.add-drag-plus
    @Test
    fun letGoInATurnTheBoardStillEndsOnAColumn() {
        list(sampleBoard)
        rule.mainClock.autoAdvance = false
        aim(Offset(408 * px, 400 * px))
        val from = off("column-sec:s1")
        var frames = 0
        while (off("column-sec:s1") > from - 20f && frames++ < 120) rule.mainClock.advanceTimeByFrame()
        rule.runOnUiThread { ui.plusEnd() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0f, off("column-sec:s1"), 1f)
    }

    // The finger back in the middle as the board turns: what's under it once the board rests takes the task.
    // @feature:board.columns @feature:tasks.add-drag-plus
    @Test
    fun offTheSideInATurnItAimsAtTheColumnThatComes() {
        list(sampleBoard)
        rule.mainClock.autoAdvance = false
        aim(Offset(408 * px, 400 * px))
        val from = off("column-sec:s1")
        var frames = 0
        while (off("column-sec:s1") > from - 20f && frames++ < 120) rule.mainClock.advanceTimeByFrame()
        aim(Offset(206 * px, 400 * px))
        rule.mainClock.advanceTimeBy(1_500)
        assertEquals(0f, off("column-sec:s1"), 1f)
        assertEquals("sec:s1", ui.plusColumn?.key)
        rule.runOnUiThread { ui.plusEnd() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    // Cancelled after the routines' column went (synced under the sheet): + is there again all the same.
    // @feature:board.columns @feature:tasks.add-drag-plus
    @Test
    fun cancelledWithItsColumnGoneThePlusComesBack() {
        var board by mutableStateOf(sampleBoard.copy(routines = sampleListRoutines))
        list({ board })
        drop(routine(0).center)
        assertTrue("its editor is open", routine != null && ui.plusAway)
        rule.runOnUiThread { board = sampleBoard.copy(routines = emptyList()) }
        rule.waitForIdle()
        rule.runOnUiThread { ui.routineEnded(saved = false) }
        rule.waitForIdle()
        assertFalse(ui.plusAway)
        assertNull(ui.place)
    }

    // The board goes on under the finger: near the bar the header folds first, then the cards scroll.
    // @feature:board.cards @feature:tasks.add-drag-plus
    @Test
    fun nearTheBarTheHeaderFoldsThenItsCardsScroll() {
        list(long())
        rule.mainClock.autoAdvance = false
        aim(Offset(150 * px, 870 * px))
        var frames = 0
        while (page.canScrollForward && frames++ < 120) {
            assertEquals("the cards wait for the header", 0f, top("column-none"), 0f)
            rule.mainClock.advanceTimeByFrame()
        }
        rule.mainClock.advanceTimeBy(500)
        assertFalse(page.canScrollForward)
        assertTrue("then they scroll", top("column-none") > 0f)
        rule.runOnUiThread { ui.plusEnd() }
        rule.mainClock.autoAdvance = true
    }

    // The copy under the finger goes: the card on the board still says where it is.
    // @feature:board.cards @feature:tasks.add-drag-plus
    @Test
    fun aCardLiftedAndLetGoStillTakesIt() {
        list(sampleBoard)
        val card = at("card-n1")
        val board = at("board")
        rule.onNodeWithTag("board").performTouchInput {
            down(card.center - board.topLeft)
            advanceEventTime(1_000)
            moveBy(Offset(4f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-n1").assertExists()
        rule.onNodeWithTag("board").performTouchInput { cancel() }
        rule.waitForIdle()
        assertEquals("n1", drop(Offset(card.center.x, card.top))?.beside?.id)
    }
}
