package com.ensydo.nativeapp.screens.arrange

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.Movable
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalWritten
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Arrange's sheet: a list dragged by its grip sends the core's moveToArea; Done closes. */
class ArrangeComposeTest : NotesComposeTest() {
    private val browse = BrowseModel(
        null,
        listOf(
            BrowseArea("home", "Home", false, listOf(BrowsePlace("garden", "Garden", 0, 0), BrowsePlace("chores", "Chores", 0, 0)), mine = true, movable = Movable(0, last = false)),
            BrowseArea("work", "Work", false, listOf(BrowsePlace("plans", "Plans", 0, 0)), mine = true, movable = Movable(1, last = true)),
        ),
        headings = true,
    )

    // @feature:views.phone-arrange @feature:lists.reorder
    @Test
    fun aListDraggedByItsGripAboveAnotherSendsItsNewPlace() {
        val moves = mutableListOf<ArrangeMove>()
        var done = 0
        rule.setContent { EnsydoTheme { ArrangeBody(browse, { moves += it }) { done++ } } }
        rule.onNodeWithTag("arrange-grip-chores").performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, -height * 0.25f)) }
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf<ArrangeMove>(ArrangeMove.List("chores", "home", 0)), moves)
        rule.onNodeWithTag("arrange-done").performClick()
        assertEquals(1, done)
    }

    // Dragged across areas, a list and a heading keep their gestures as the rows reorder.
    // @feature:views.phone-arrange
    @Test
    fun aListGoesIntoAnotherAreaAndAnAreaPastAnother() {
        val moves = mutableListOf<ArrangeMove>()
        rule.setContent { EnsydoTheme { ArrangeBody(browse, { moves += it }) {} } }
        rule.onNodeWithTag("arrange-grip-garden").performTouchInput {
            down(center)
            repeat(9) { moveBy(Offset(0f, height * 0.25f)) }
            up()
        }
        rule.waitForIdle()
        rule.onNodeWithTag("arrange-area-grip-home").performTouchInput {
            down(center)
            repeat(24) { moveBy(Offset(0f, height * 0.25f)) }
            up()
        }
        rule.waitForIdle()
        // (Where among Work's lists depends on when the rows were laid out again.)
        assertEquals(listOf("garden" to "work"), moves.filterIsInstance<ArrangeMove.List>().map { it.id to it.area })
        assertEquals(listOf<ArrangeMove>(ArrangeMove.Area("home", 1)), moves.filterIsInstance<ArrangeMove.Area>())
    }

    // TalkBack can't drag: the grip's actions move the row a step, past the edge into the next area.
    // @feature:views.phone-arrange
    @Test
    fun aGripsActionsMoveItsRowAStep() {
        val moves = mutableListOf<ArrangeMove>()
        rule.setContent { EnsydoTheme { ArrangeBody(browse, { moves += it }) {} } }
        fun actions(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsActions.CustomActions]
        fun act(tag: String, label: String) = rule.runOnUiThread { actions(tag).first { it.label == label }.action() }
        act("arrange-grip-garden", "Move down")
        act("arrange-grip-chores", "Move down")
        act("arrange-grip-plans", "Move up")
        act("arrange-area-grip-work", "Move up")
        assertEquals(
            listOf(ArrangeMove.List("garden", "home", 1), ArrangeMove.List("chores", "work", 0), ArrangeMove.List("plans", "home", 2), ArrangeMove.Area("work", 0)),
            moves,
        )
        // Nowhere to go that way: not offered.
        assertEquals(listOf("Move down"), actions("arrange-grip-garden").map { it.label })
        assertEquals(listOf("Move up"), actions("arrange-area-grip-work").map { it.label })
    }

    /** A keyboard has the grip too: the arrows move its row a step (eTJgNVCf). */
    // @feature:views.phone-arrange
    @Test
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    fun theArrowsMoveAGripsRow() {
        val moves = mutableListOf<ArrangeMove>()
        rule.setContent { EnsydoTheme { ArrangeBody(browse, { moves += it }) {} } }
        val grip = rule.onNodeWithTag("arrange-grip-garden")
        grip.performSemanticsAction(SemanticsActions.RequestFocus)
        grip.performKeyInput { pressKey(androidx.compose.ui.input.key.Key.DirectionDown) }
        rule.waitForIdle()
        assertEquals(listOf<ArrangeMove>(ArrangeMove.List("garden", "home", 1)), moves)
        // Nowhere to go up: the arrow leaves the grip instead.
        grip.performKeyInput { pressKey(androidx.compose.ui.input.key.Key.DirectionUp) }
        rule.waitForIdle()
        grip.assertIsNotFocused()
        assertEquals(listOf<ArrangeMove>(ArrangeMove.List("garden", "home", 1)), moves)
    }

    /** A store that takes 3 seconds to write the drop: the list stays where it was dropped, and is there after (8nq2R9Xq). */
    // @feature:views.phone-arrange @feature:lists.reorder
    @Test
    fun aDroppedListStaysUntilASlowStoreHasIt() {
        val store = HeldStore().apply { hold() }
        var shown by mutableStateOf(browse)
        val moves = mutableListOf<ArrangeMove>()
        rule.setContent { EnsydoTheme { CompositionLocalProvider(LocalWritten provides store::written) { ArrangeBody(shown, { moves += it }) {} } } }
        fun top(id: String) = rule.onNodeWithTag("arrange-grip-$id").fetchSemanticsNode().boundsInRoot.top
        fun first(id: String, other: String, at: String) = assertTrue("$at: $id ${top(id)}, $other ${top(other)}", top(id) < top(other))
        rule.onNodeWithTag("arrange-grip-chores").performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, -height * 0.25f)) }
            up()
        }
        rule.waitForIdle()
        assertEquals(1, moves.size)
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        first("chores", "garden", "held back 3 s")
        store.answer()
        shown = browse.copy(areas = browse.areas.map { if (it.id == "home") it.copy(lists = it.lists.reversed()) else it })
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        first("chores", "garden", "written")
    }

    /** Written, and the lists are as they were (refused): the dropped one goes back. */
    // @feature:views.phone-arrange
    @Test
    fun aListTheCoreDidNotMoveGoesBackOnceTheStoreAnswered() {
        val store = HeldStore().apply { hold() }
        rule.setContent { EnsydoTheme { CompositionLocalProvider(LocalWritten provides store::written) { ArrangeBody(browse, {}) {} } } }
        rule.onNodeWithTag("arrange-grip-chores").performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, -height * 0.25f)) }
            up()
        }
        rule.waitForIdle()
        store.answer()
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        fun top(id: String) = rule.onNodeWithTag("arrange-grip-$id").fetchSemanticsNode().boundsInRoot.top
        assertTrue(top("garden") < top("chores"))
    }
}
