package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.PageHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The calendars' events above a smart view's board (the web's `ScheduleBlock` over the columns):
 * Today's day and Upcoming's week as the core sends them (`dayEvents`, `weekEvents`), under
 * Schedule; a tap opens the event; none without events. The board ticks when one of them ends. A
 * long day stays in its box (at most 30% of the screen) and scrolls there, the columns under it.
 */
class SmartBoardEventsComposeTest : NotesComposeTest() {
    private val today = JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText())

    private val event = """{"key":"home/lunch","title":"Lunch","color":"blue","free":false,"joinUrl":null,
        "startMs":1797336000000,"past":false,"time":{"kind":"between","start":720,"end":780}}"""

    private fun model(more: String): SmartBoardModel {
        val json = JSONObject(today.toString())
        val extra = JSONObject("{$more}")
        extra.keys().forEach { json.put(it, extra.get(it)) }
        return SmartBoardModel.parse(json)
    }

    private fun show(m: SmartBoardModel, opened: MutableList<String> = mutableListOf()) {
        rule.setContent {
            EnsydoTheme {
                SmartBoardPage(
                    ScreenState.Ready(m), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                    empty = {},
                    onOpenEvent = { opened.add(it) },
                )
            }
        }
    }

    // @feature:views.smart-board
    @Test
    fun todaysEventsAreAboveItsColumnsAndATapOpensOne() {
        val m = model(""""dayEvents":{"chips":[],"rows":[$event],"nextChangeAt":1781000000000,"count":1}""")
        assertEquals(1781000000000L, m.nextTickAt)
        val opened = mutableListOf<String>()
        show(m, opened)
        await { count("section-schedule") == 1 }
        rule.onNode(hasTestTag("event-home/lunch")).performClick()
        await { opened == listOf("home/lunch") }
    }

    // @feature:views.smart-board
    @Test
    fun upcomingsWeekIsAboveItsColumnsByDay() {
        val week = """"weekEvents":{"days":[{"date":"2026-12-16","days":1,"chips":[],"rows":[$event],"count":1}],"nextChangeAt":null,"count":1}"""
        show(model(week))
        await { count("section-schedule") == 1 }
        await { count("schedule-day-2026-12-16") == 1 }
    }

    // @feature:views.smart-board
    @Test
    fun aLongDayOfEventsScrollsInItsOwnBoxAboveTheColumns() {
        val rows = (0 until 30).joinToString(",") { i -> event.replace("home/lunch", "home/e$i") }
        show(model(""""dayEvents":{"chips":[],"rows":[$rows],"nextChangeAt":null,"count":30}"""))
        await { count("board-schedule") == 1 }
        val box = rule.onNodeWithTag("board-schedule").fetchSemanticsNode().boundsInRoot
        val screen = rule.onRoot().fetchSemanticsNode().boundsInRoot
        // At most 30% of the screen's height (the web's 30vh), the columns right under it, on screen.
        assertTrue(box.height <= screen.height * 0.3f + 1f)
        val board = { rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot }
        val top = board().top
        assertTrue(top >= box.bottom - 1f && top < screen.bottom)
        // The last event, scrolled to in the box: the columns stay where they are.
        rule.onNodeWithTag("board-schedule").performScrollToNode(hasTestTag("event-home/e29"))
        rule.waitForIdle()
        rule.onNodeWithTag("event-home/e29").assertIsDisplayed()
        assertEquals(top, board().top, 1f)
    }

    // @feature:views.smart-board
    @Test
    fun noEventsNoSchedule() {
        show(model(""""dayEvents":{"chips":[],"rows":[],"nextChangeAt":null,"count":0}"""))
        rule.waitForIdle()
        assertEquals(0, count("section-schedule"))
    }
}
