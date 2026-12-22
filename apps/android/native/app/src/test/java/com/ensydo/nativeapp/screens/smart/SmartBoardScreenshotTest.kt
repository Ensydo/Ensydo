package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.today.TodayBoard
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

    private fun capture(name: String, card: Boolean = false) = captureRoboImage("screenshots/$name.png") {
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
}
