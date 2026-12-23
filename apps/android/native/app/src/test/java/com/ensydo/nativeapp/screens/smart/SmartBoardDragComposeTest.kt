package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A card dragged between a smart view's columns (Today's board from the core's JSON,
 * smart-board-today.json): held, it lifts; let go in another column that takes drops, the core's
 * batch `dropColumn` is sent with both columns' keys; Pinned and Overdue take none. Let go at a
 * new place in its own column, its place goes along (before which card); a selected card takes
 * the others selected along. Held and let go still, it's selected, as a row is. On a tablet's
 * width, where the columns stand side by side.
 */
@Config(qualifiers = "w900dp-h915dp-xxhdpi")
class SmartBoardDragComposeTest : NotesComposeTest() {
    private val model = SmartBoardModel.parse(JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText()))

    private val dropped = mutableListOf<ColumnDrop>()

    private val held = mutableListOf<String>()

    private fun show(picked: Set<String> = emptySet()) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalRowSelection provides RowSelection(picked, null) { held.add(it) }) {
                    SmartBoardPage(
                        ScreenState.Ready(model), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                        empty = {},
                        onDropColumn = { dropped.add(it) },
                    )
                }
            }
        }
        rule.waitForIdle()
    }

    /** Holds card [id] and lets it go [dx] dp to the side and [dyPx] px down. */
    private fun drag(id: String, dx: Float, dyPx: Float = 0f) {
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
            moveTo(start + Offset(dx * density, dyPx))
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
        val drop = dropped.single()
        assertEquals("passport", drop.id)
        assertEquals(JSONObject(overdue).toString(), JSONObject(drop.from).toString())
        assertEquals(JSONObject(work).toString(), JSONObject(drop.slot.part).toString())
        // Sorted by date, another column has no place: the sorting puts it.
        assertFalse(drop.slot.placed)
        assertEquals(JSONObject(model.of!!).toString(), JSONObject("""{"kind":"today"}""").toString())
        assertEquals(model.of, drop.of)
    }

    // @feature:views.smart-board
    @Test
    fun aCardLetGoAtANewPlaceInItsOwnColumnSendsItsPlace() {
        show()
        // Work's second card, held and let go up above its first: right before it (it takes its date).
        val plan = rule.onNodeWithTag("card-plan").fetchSemanticsNode().boundsInRoot
        val reviews = rule.onNodeWithTag("card-reviews").fetchSemanticsNode().boundsInRoot
        drag("reviews", 0f, plan.top - reviews.top)
        val drop = dropped.single()
        assertEquals("reviews", drop.id)
        val work = JSONObject("""{"kind":"group","group":{"kind":"list","id":"work"}}""").toString()
        assertEquals(work, JSONObject(drop.from).toString())
        assertEquals(work, JSONObject(drop.slot.part).toString())
        assertTrue(drop.slot.placed)
        assertEquals("plan", drop.slot.before)
    }

    // @feature:tasks.selection
    @Test
    fun aCardHeldAndLetGoStillIsSelectedNotDropped() {
        show()
        val card = rule.onNodeWithTag("card-reviews").fetchSemanticsNode().boundsInRoot
        val board = rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot
        val at = Offset(card.center.x - board.left, card.top + 20f - board.top)
        rule.onNodeWithTag("board").performTouchInput {
            down(at)
            advanceEventTime(1_000)
            moveTo(at + Offset(2f, 0f))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("reviews"), held)
        assertEquals(emptyList<ColumnDrop>(), dropped)
    }

    // @feature:views.smart-board
    @Test
    fun aSelectedCardDraggedTakesTheOthersSelectedAlong() {
        show(picked = setOf("passport", "plumber"))
        drag("passport", 332f)
        val drop = dropped.single()
        assertEquals("passport", drop.id)
        assertEquals(listOf("plumber"), drop.with)
    }

    // @feature:views.smart-board
    @Test
    fun overdueTakesNoDrop() {
        show()
        // One column to the left: Overdue, which takes none.
        drag("plan", -332f)
        assertEquals(emptyList<ColumnDrop>(), dropped)
    }
}
