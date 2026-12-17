package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The Move sheet on the core's sample sheets (src/test/resources/routine-move.json): a tap picks
 * (the core works out the next sheet), the button sends the core's pick, as the sample's events.
 */
class RoutineMoveComposeTest : NotesComposeTest() {
    private val sample = JSONObject(javaClass.getResource("/routine-move.json")!!.readText())
    private val sheets = sample.getJSONArray("sheets")
    private val events = sample.getJSONArray("events")
    private val home = "c0313260-388a-4928-b303-b7e22c7f1065"
    private val picks = mutableListOf<MovePick>()
    private val moves = mutableListOf<MovePick>()
    private var shown by mutableIntStateOf(0)

    private fun start() = rule.setContent {
        EnsydoTheme { Column { RoutineMove(RoutineMoveModel.parse(sheets.getJSONObject(shown)), { picks += it }) { moves += it } } }
    }

    private fun event(i: Int) = events.getJSONObject(i).let { MovePick(if (it.isNull("list")) null else it.getString("list"), it.getString("mode")) }

    // @feature:habits.move
    @Test
    fun picking_a_list_moves_it_there() {
        start()
        // Not shared: no Only me; nothing picked yet, nothing to do.
        rule.onNodeWithTag("routine-move-me").assertDoesNotExist()
        rule.onNodeWithText("Move").assertExists()
        rule.onNodeWithTag("routine-move-save").performClick()
        rule.onNodeWithTag("routine-move-list-$home").performClick()
        assertEquals(listOf(MovePick(home, "together")), picks)
        shown = 1
        rule.onNodeWithText("Move to Home").assertExists()
        rule.onNodeWithTag("routine-move-save").performClick()
        assertEquals(listOf(event(0)), moves)
    }

    // @feature:habits.move
    @Test
    fun a_mode_in_its_own_list_saves_and_only_me_moves_it_out() {
        shown = 2
        start()
        rule.onNodeWithTag("routine-move-mode-each").performClick()
        assertEquals(listOf(MovePick(home, "each")), picks)
        shown = 3
        rule.onNodeWithText("Save").assertExists()
        rule.onNodeWithTag("routine-move-save").performClick()
        rule.onNodeWithTag("routine-move-me").performClick()
        assertEquals(MovePick(null, "each"), picks.last())
        shown = 4
        // Only me has no mode.
        rule.onNodeWithTag("routine-move-mode-each").assertDoesNotExist()
        rule.onNodeWithText("Move to Only me").assertExists()
        rule.onNodeWithTag("routine-move-save").performClick()
        assertEquals(listOf(event(1), event(2)), moves)
    }
}
