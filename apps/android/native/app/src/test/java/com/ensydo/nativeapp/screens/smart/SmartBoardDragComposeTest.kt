package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.PageHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A card dragged between a smart view's columns (Today's board from the core's JSON,
 * smart-board-today.json): held, it lifts; let go in another column that takes drops, the core's
 * batch `dropColumn` is sent with both columns' keys; Pinned and Overdue take none. On a tablet's
 * width, where the columns stand side by side.
 */
@Config(qualifiers = "w900dp-h915dp-xxhdpi")
class SmartBoardDragComposeTest : NotesComposeTest() {
    private val model = SmartBoardModel.parse(JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText()))

    private val dropped = mutableListOf<Triple<String, String, String>>()

    private fun show() {
        rule.setContent {
            EnsydoTheme {
                SmartBoardPage(
                    ScreenState.Ready(model), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                    empty = {},
                    onDropColumn = { id, from, to -> dropped.add(Triple(id, from, to)) },
                )
            }
        }
        rule.waitForIdle()
    }

    /** Holds card [id] and lets it go [dx] dp to the side. */
    private fun drag(id: String, dx: Float) {
        val board = rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot
        val card = rule.onNodeWithTag("card-$id").fetchSemanticsNode().boundsInRoot
        val start = Offset(card.center.x - board.left, card.top + 20f - board.top)
        rule.onNodeWithTag("board").performTouchInput {
            down(start)
            advanceEventTime(1_000)
            moveTo(start + Offset(4f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-$id").assertExists()
        rule.onNodeWithTag("board").performTouchInput {
            moveTo(start + Offset(dx * density, 0f))
            up()
        }
        rule.waitForIdle()
        rule.onNodeWithTag("lifted-$id").assertDoesNotExist()
    }

    // @feature:views.smart-board
    @Test
    fun aCardLetGoInAnotherColumnSendsBothColumnsKeys() {
        show()
        // One column (320 dp and the 12 dp gap) to the right: Overdue's card into Work's column.
        drag("passport", 332f)
        val overdue = """{"kind":"group","group":{"kind":"overdue"}}"""
        val work = """{"kind":"group","group":{"kind":"list","id":"work"}}"""
        assertEquals(1, dropped.size)
        val (id, from, to) = dropped.single()
        assertEquals("passport", id)
        assertEquals(JSONObject(overdue).toString(), JSONObject(from).toString())
        assertEquals(JSONObject(work).toString(), JSONObject(to).toString())
    }

    // @feature:views.smart-board
    @Test
    fun overdueTakesNoDrop() {
        show()
        // One column to the left: Overdue, which takes none.
        drag("plan", -332f)
        assertEquals(emptyList<Triple<String, String, String>>(), dropped)
    }
}
