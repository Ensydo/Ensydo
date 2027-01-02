package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.EventTime
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.screens.today.TodayBoard
import com.ensydo.nativeapp.screens.today.TodayEvent
import com.ensydo.nativeapp.screens.today.TodayEvents
import com.ensydo.nativeapp.screens.upcoming.ScheduleDay
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Today as a board (Sk7dTdLv) at the phone's 412 dp, light and dark, against the recorded images
 * in app/screenshots: the core's columns (smart-board-today.json, written by the core's test):
 * Pinned, Overdue, a column per list with a card's subtasks under it, This Evening; and View
 * options with its Layout on Board.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SmartBoardScreenshotTest {
    private val sample = SmartBoardModel.parse(JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText()))

    /** Its day's events (one all day, one over, one to come) and routines, with cards. */
    private fun mixed(byDate: Boolean): SmartBoardModel {
        fun event(key: String, title: String, color: String, past: Boolean, time: EventTime, call: String? = null, start: Long = 0) =
            TodayEvent(key, title, color, false, call, start, past, time)
        val day = ScheduleDay(
            "2026-12-15", 0,
            TodayEvents(
                listOf(event("b", "Mia's birthday", "green", false, EventTime.AllDay)),
                listOf(
                    event("s", "Team stand-up", "blue", true, EventTime.Between(570, 585), "https://meet.example.com/a"),
                    event("r", "Design review", "blue", false, EventTime.Between(930, 960), start = Long.MAX_VALUE),
                ),
            ),
        )
        val board = sample.board.copy(routines = sampleTodayRoutines, options = sample.board.options.copy(view = sample.board.options.view.copy(cards = true)))
        if (!byDate) return sample.copy(board = board.copy(schedule = listOf(day)))
        val today = board.columns.first { it.drops }.copy(key = "day", head = PartHead.Group("day", "2026-12-15", 0, 0, null, null), events = day)
        return sample.copy(board = board.copy(columns = listOf(today)))
    }

    private fun capture(name: String, card: Boolean = false, sample: SmartBoardModel = this.sample) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val ui = remember { Chrome().apply { if (card) headerMenu = HeaderMenu.View } }
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TodayBoard(ScreenState.Ready(sample), ui, {}, { _, _ -> }, {})
                SmartViewCard(ui, sample.board.options, {}, overdue = true, board = true, onLayout = {})
            }
        }
    }

    // @feature:views.smart-board
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("today-board-light")

    // @feature:views.smart-board
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("today-board-dark")

    // View options on Today's board: Layout on Board, no Overdue place, no Completed column.
    // @feature:views.smart-board
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun options() = capture("today-board-options-light", card = true)

    // Events and routines in columns like the tasks' (aANPPMy5); wide, to see them side by side.
    // @feature:views.smart-board @feature:calendars.events-in-today @feature:board.habits-column
    @Test
    @Config(qualifiers = "w900dp-h600dp-xhdpi")
    fun mixed() = capture("today-board-mixed-light", sample = mixed(byDate = false))

    // @feature:views.smart-board @feature:calendars.events-in-today @feature:board.habits-column
    @Test
    @Config(qualifiers = "w900dp-h600dp-night-xhdpi")
    fun mixedDark() = capture("today-board-mixed-dark", sample = mixed(byDate = false))

    // By date the events are at the top of their day's column, the routines' column before it.
    // @feature:views.smart-board @feature:calendars.events-in-today @feature:board.habits-column
    @Test
    @Config(qualifiers = "w900dp-h600dp-xhdpi")
    fun mixedByDate() = capture("today-board-mixed-date-light", sample = mixed(byDate = true))
}
