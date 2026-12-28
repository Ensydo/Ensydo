package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.ListDrop
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.PickRegistry
import com.ensydo.nativeapp.ui.QuickDrop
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
    private val picks = PickRegistry()
    private val quicks = mutableListOf<Pair<String, String>>()
    private val moves = mutableListOf<Pair<String, String>>()
    private val listDrop = ListDrop(picks).apply {
        onQuick = { t, o -> quicks += t to o }
        onMove = { t, l -> moves += t to l }
    }

    private fun show(picked: Set<String> = emptySet()) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalRowSelection provides RowSelection(picked, null) { held.add(it) }, LocalListDrop provides listDrop) {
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
        // (No new board comes here: a moment after the store answered, the copy goes.)
        rule.mainClock.advanceTimeBy(2_000)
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

    /** Lifts card [id] and moves it to [root] (a point in the root, px), without letting go. */
    private fun liftTo(id: String, root: Offset): Offset {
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
        val at = root - board.topLeft
        rule.onNodeWithTag("board").performTouchInput { moveTo(at) }
        rule.waitForIdle()
        return at
    }

    /** Let go on Quick edit's option, the card's option is set and no column takes it (tasks.quick-edit). */
    // @feature:tasks.quick-edit
    @Test
    fun aCardLetGoOnQuickEditSetsTheOptionAndDropsInNoColumn() {
        show()
        // Quick edit where the card's next column is: over it the column takes nothing.
        val card = rule.onNodeWithTag("card-passport").fetchSemanticsNode().boundsInRoot
        val over = Offset(card.center.x + 332f * rule.density.density, card.top + 20f)
        listDrop.quick.bounds = Rect(over.x - 100f, over.y - 50f, over.x + 100f, over.y + 50f)
        val at = liftTo("passport", over)
        assertEquals(QuickDrop.State.Hover, listDrop.quick.state)
        // Held, it opens (QuickEdit's job, not drawn here): its options' places.
        rule.runOnIdle {
            listDrop.quick.open()
            listDrop.quick.options["p3"] = listDrop.quick.bounds
        }
        rule.onNodeWithTag("board").performTouchInput {
            moveTo(at + Offset(2f, 0f))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("passport" to "p3"), quicks)
        assertTrue("no column took it: $dropped", dropped.isEmpty())
    }

    /** Let go on a list in Browse (opened from the bar's button), the card moves there (tasks.move). */
    // @feature:tasks.move
    @Test
    fun aCardLetGoOnAListInBrowseMovesThere() {
        show()
        val board = rule.onNodeWithTag("board").fetchSemanticsNode().boundsInRoot
        val card = rule.onNodeWithTag("card-passport").fetchSemanticsNode().boundsInRoot
        // The Browse button under the next column, and the list Home in Browse where it opens.
        val slot = Offset(card.center.x + 332f * rule.density.density, card.top + 20f)
        listDrop.browseSlot = Rect(slot.x - 50f, slot.y - 50f, slot.x + 50f, slot.y + 50f)
        picks.rects["list:home"] = Rect(board.left, slot.y - 50f, board.right, slot.y + 50f)
        val at = liftTo("passport", slot)
        assertEquals(true, listDrop.onSlot)
        rule.runOnIdle { listDrop.open() }
        rule.onNodeWithTag("board").performTouchInput {
            moveTo(at + Offset(2f, 0f))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("passport" to "home"), moves)
        assertTrue("no column took it: $dropped", dropped.isEmpty())
    }
}
