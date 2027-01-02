package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.BoardCard
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.screens.upcoming.ScheduleDay
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.PageHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The calendars' events on a smart view's board, where the core puts them: a Schedule column before
 * the routines' and the tasks' (`schedule`), by day while it's the week's, or by date at the top of
 * their day's column (a column's `events`), also with no task in it. A tap opens the event. The
 * board ticks when one of them ends.
 */
class SmartBoardEventsComposeTest : NotesComposeTest() {
    private val today = JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText())

    private val event = """{"key":"home/lunch","title":"Lunch","color":"blue","free":false,"joinUrl":null,
        "startMs":1797336000000,"past":false,"time":{"kind":"between","start":720,"end":780}}"""

    private fun day(date: String, days: Int, rows: String = event) = """{"date":"$date","days":$days,"chips":[],"rows":[$rows]}"""

    private fun model(more: String): SmartBoardModel {
        val json = JSONObject(today.toString())
        val extra = JSONObject("{$more}")
        extra.keys().forEach { json.put(it, extra.get(it)) }
        return SmartBoardModel.parse(json)
    }

    /** By date: today's column with the events over [task]s, tomorrow's with only events. */
    private fun byDate(rows: String = event, cards: Boolean = false): SmartBoardModel {
        val m = model("")
        val card = m.board.columns.first { it.cards.isNotEmpty() && it.drops }.cards.first()
        fun head(date: String, days: Long) = PartHead.Group("day", date, days, 0, null, null)
        fun column(date: String, days: Long, cards: List<BoardCard>) = BoardColumn(
            "group:$date", null, head(date, days), cards, cards.size, """{"day":"$date"}""", drops = true,
            events = ScheduleDay.parse(JSONObject(day(date, days.toInt(), if (days == 0L) rows else event.replace("lunch", "tea")))),
        )
        val columns = listOf(column("2026-12-15", 0, listOf(card)), column("2026-12-16", 1, emptyList()))
        return m.copy(board = m.board.copy(columns = columns, routines = emptyList(), options = m.board.options.copy(group = "due", view = m.board.options.view.copy(cards = cards))))
    }

    private val opened = mutableListOf<String>()
    private val dropped = mutableListOf<ColumnDrop>()

    private var shown by mutableStateOf<SmartBoardModel?>(null)

    private fun show(m: SmartBoardModel) {
        shown = m
        rule.setContent {
            EnsydoTheme {
                SmartBoardPage(
                    ScreenState.Ready(shown!!), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                    empty = {},
                    onOpenEvent = { opened.add(it) },
                    onDropColumn = { dropped.add(it) },
                )
            }
        }
        rule.waitForIdle()
    }

    private fun box(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = WIDE)
    fun theScheduleIsTheFirstColumnAndATapOpensAnEvent() {
        val m = model(""""schedule":[${day("2026-12-15", 0)}],"eventsChangeAt":1781000000000""").let { it.copy(board = it.board.copy(routines = sampleTodayRoutines)) }
        assertEquals(1781000000000L, m.nextTickAt)
        show(m)
        rule.onNodeWithTag("section-schedule").assertExists()
        assertTrue(box("board-schedule").right <= box("habits-column").left)
        // (Only today: its column needs no day's name.)
        rule.onNode(hasText("Today") and hasAnyAncestor(hasTestTag("board-schedule"))).assertDoesNotExist()
        rule.onNodeWithTag("event-2026-12-15/home/lunch").performClick()
        await { opened == listOf("home/lunch") }
    }

    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = WIDE)
    fun upcomingsWeekIsInItByDay() {
        show(model(""""schedule":[${day("2026-12-15", 0)},${day("2026-12-16", 1, event.replace("lunch", "tea"))}]"""))
        rule.onNode(hasText("Tomorrow") and hasAnyAncestor(hasTestTag("board-schedule"))).assertExists()
        assertTrue(box("schedule-day-2026-12-15").bottom <= box("schedule-day-2026-12-16").top)
    }

    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = WIDE)
    fun byDateADaysEventsAreOverItsTasks() {
        val m = byDate()
        val id = m.board.columns[0].cards[0].id
        show(m)
        rule.onNodeWithTag("board-schedule").assertDoesNotExist()
        assertTrue(box("event-2026-12-15/home/lunch").bottom <= box("card-$id").top)
        // A day with events only has its column too.
        rule.onNodeWithTag("event-2026-12-16/home/tea").performClick()
        await { opened == listOf("home/tea") }
    }

    /** Let go on a day's events, a card lands in that day; they themselves don't lift. */
    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = WIDE)
    fun aCardLetGoOnADaysEventsGoesIntoThatDay() {
        val m = byDate(cards = true)
        val id = m.board.columns[0].cards[0].id
        show(m)
        val board = box("board").topLeft
        val from = box("card-$id").let { Offset(it.center.x, it.top + 20f) } - board
        val to = box("event-2026-12-16/home/tea").center - board
        drag(from, to)
        assertEquals(listOf(id to m.board.columns[1].group), dropped.map { it.id to it.slot.part })
        dropped.clear()
        drag(to, from)
        assertEquals(emptyList<ColumnDrop>(), dropped)
    }

    /** Let go on the events over its own column's cards, it stays the first. */
    // @feature:views.smart-board
    @Test
    @Config(qualifiers = WIDE)
    fun theEventsDontCountAsACardsPlace() {
        val m = byDate().let { m ->
            val first = m.board.columns[0]
            val two = first.cards[0].let { c -> c.copy(row = c.row.copy(task = c.row.task.copy(id = "second"))) }
            m.copy(board = m.board.copy(columns = listOf(first.copy(cards = first.cards + two)) + m.board.columns.drop(1), options = m.board.options.copy(sort = "manual")))
        }
        val id = m.board.columns[0].cards[0].id
        show(m)
        val board = box("board").topLeft
        drag(box("card-second").let { Offset(it.center.x, it.top + 20f) } - board, box("event-2026-12-15/home/lunch").center - board)
        assertEquals(listOf("second" to id), dropped.map { it.id to it.slot.before })
    }

    private fun drag(from: Offset, to: Offset) {
        rule.onNodeWithTag("board").performTouchInput {
            down(from)
            advanceEventTime(1_000)
            moveTo(from + Offset(4f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("board").performTouchInput {
            moveTo(to)
            up()
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
    }

    // A long day scrolls in its column, as its cards do; the other columns stay.
    // @feature:views.smart-board
    @Test
    @Config(qualifiers = WIDE)
    fun aLongDayScrollsInItsColumn() {
        val rows = (0 until 30).joinToString(",") { i -> event.replace("home/lunch", "home/e$i") }
        val m = byDate(rows)
        show(m)
        val other = box("event-2026-12-16/home/tea")
        rule.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("column-group:2026-12-15"))).performScrollToIndex(1)
        rule.waitForIdle()
        rule.onNodeWithTag("card-${m.board.columns[0].cards[0].id}").assertIsDisplayed()
        assertEquals(other, box("event-2026-12-16/home/tea"))
    }

    /** A phone's board without its events yet, and with them, its routines first till then. */
    private val late get() = listOf("", """"schedule":[${day("2026-12-15", 0)}]""").map { more -> model(more).let { it.copy(board = it.board.copy(routines = sampleTodayRoutines)) } }

    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    fun aScheduleThatComesLateIsWhatABoardOpensOn() {
        val (without, with) = late
        show(without)
        val start = box("habits-column").left
        shown = with
        rule.waitForIdle()
        rule.onNodeWithTag("board-schedule").assertIsDisplayed()
        assertEquals(start, box("board-schedule").left)
    }

    private fun staysAfter(scroll: SemanticsNodeInteraction.() -> Unit) {
        val (without, with) = late
        show(without)
        rule.onNodeWithTag("board").scroll()
        rule.waitForIdle()
        val column = "column-" + without.board.columns.first().key
        val at = box(column).left
        shown = with
        rule.waitForIdle()
        assertEquals(at, box(column).left)
        rule.onNodeWithTag("board-schedule").assertDoesNotExist()
    }

    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    fun aScrolledBoardStaysWhereItIsWhenItsScheduleComes() = staysAfter { performTouchInput { swipeLeft() } }

    /** As the jump menu with Animations off: there at once. */
    // @feature:views.smart-board @feature:calendars.events-in-today
    @Test
    fun aBoardJumpedOnItStaysWhereItIsWhenItsScheduleComes() = staysAfter { performScrollToIndex(1) }

    // @feature:views.smart-board
    @Test
    fun noEventsNoSchedule() {
        show(model(""""schedule":[]"""))
        assertEquals(0, count("section-schedule"))
    }
}

private const val WIDE = "w1200dp-h915dp-mdpi"
