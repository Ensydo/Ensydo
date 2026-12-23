package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.RowSelection
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A drag goes by the board and the selection as they are when it's let go, not as they were at
 * the board's first touch (6mdGTUh4): the touch handler outlives recompositions, so the drop it
 * calls must be the newest. Wide enough for all of Today's columns side by side.
 */
@Config(qualifiers = "w1800dp-h915dp-xxhdpi")
class SmartBoardDragLatestComposeTest : NotesComposeTest() {
    private val json = javaClass.getResource("/smart-board-today.json")!!.readText()
    private val dropped = mutableListOf<ColumnDrop>()
    private var picked by mutableStateOf(emptySet<String>())
    private var model by mutableStateOf(SmartBoardModel.parse(JSONObject(json)))

    private val work = JSONObject("""{"kind":"group","group":{"kind":"list","id":"work"}}""").toString()
    private val home = JSONObject("""{"kind":"group","group":{"kind":"list","id":"home"}}""").toString()

    private fun show() {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalRowSelection provides RowSelection(picked, null) {}) {
                    SmartBoardPage(
                        ScreenState.Ready(model), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                        empty = {},
                        onDropColumn = { dropped.add(it) },
                    )
                }
            }
        }
        rule.waitForIdle()
        // The board's first touch: a tap on its corner starts its touch handler.
        rule.onNodeWithTag("board").performTouchInput {
            down(Offset(2f, 2f))
            up()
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
    }

    /** Today's board with [change] made to its columns' rows (by the column's list id). */
    private fun board(change: (Map<String, org.json.JSONArray>) -> Unit): SmartBoardModel {
        val o = JSONObject(json)
        val columns = o.getJSONArray("columns")
        val rows = (0 until columns.length()).map { columns.getJSONObject(it) }
            .mapNotNull { c -> c.getJSONObject("key").optJSONObject("group")?.optString("id")?.takeIf { it.isNotEmpty() }?.let { it to c.getJSONArray("rows") } }
            .toMap()
        change(rows)
        for (i in 0 until columns.length()) columns.getJSONObject(i).let { it.put("count", it.getJSONArray("rows").length()) }
        return SmartBoardModel.parse(o)
    }

    private fun take(rows: org.json.JSONArray, id: String): JSONObject {
        val i = (0 until rows.length()).first { rows.getJSONObject(it).getJSONObject("task").getString("id") == id }
        return rows.getJSONObject(i).also { rows.remove(i) }
    }

    // @feature:views.smart-board
    @Test
    fun aSelectionClearedAfterTheFirstTouchIsNotTakenAlong() {
        picked = setOf("reviews", "plumber")
        show()
        rule.runOnIdle { picked = emptySet() }
        drag("reviews", 332f)
        assertEquals(emptyList<String>(), dropped.single().with)
    }

    // @feature:views.smart-board
    @Test
    fun aCardSelectedAfterTheFirstTouchIsTakenAlong() {
        show()
        rule.runOnIdle { picked = setOf("reviews", "chapter") }
        drag("reviews", 332f)
        assertEquals(listOf("chapter"), dropped.single().with)
    }

    // @feature:views.smart-board
    @Test
    fun aCardMovedAndMovedBackComesFromWhereItIsNow() {
        show()
        drag("reviews", 332f)
        assertEquals(work, JSONObject(dropped.last().from).toString())
        // The core moved it to Home: dragged back, it comes from Home.
        rule.runOnIdle { model = board { it.getValue("home").put(take(it.getValue("work"), "reviews").apply { getJSONObject("task").put("listId", "home") }) } }
        rule.waitForIdle()
        drag("reviews", -332f)
        assertEquals(2, dropped.size)
        assertEquals(home, JSONObject(dropped.last().from).toString())
        assertEquals(work, JSONObject(dropped.last().slot.part).toString())
    }

    // @feature:views.smart-board
    @Test
    fun aCardThatCameAfterTheFirstTouchCanBeDropped() {
        show()
        rule.runOnIdle {
            model = board {
                val home = it.getValue("home")
                home.put(JSONObject(home.getJSONObject(0).toString()).apply { getJSONObject("task").put("id", "fresh").put("title", "Fresh") })
            }
        }
        rule.waitForIdle()
        drag("fresh", -332f)
        val drop = dropped.single()
        assertEquals("fresh", drop.id)
        assertEquals(home, JSONObject(drop.from).toString())
    }
}
