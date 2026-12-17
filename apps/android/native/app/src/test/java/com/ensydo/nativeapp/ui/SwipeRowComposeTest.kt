package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.down
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.up
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A swipe on a task row, on Robolectric with the real row. */
class SwipeRowComposeTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Call the dentist", false, "inbox")
    private val checked = mutableListOf<Pair<String, Boolean>>()
    private var opened = 0
    private val picked = mutableListOf<String>()

    private fun show(selection: RowSelection = RowSelection()) {
        rule.setContent {
            EnsydoTheme {
                val ui = remember { Chrome() }
                CompositionLocalProvider(LocalRowSelection provides selection) {
                    Box(Modifier.fillMaxWidth()) {
                        SwipeRow(task, ui, { t, d -> checked += t.id to d }, Modifier.testTag("swipe")) {
                            TaskRow(task, ui, onOpen = { opened++ }, onCheck = { t, d -> checked += t.id to d })
                        }
                    }
                }
            }
        }
    }

    private fun swipe(dx: Float, fromX: Float = 300f) = rule.onNodeWithTag("task-t1").performTouchInput {
        down(Offset(fromX, 20f))
        moveBy(Offset(dx / 2f, 0f))
        moveBy(Offset(dx / 2f, 0f))
        up()
    }

    // @feature:tasks.swipe-actions
    @Test
    fun a_right_swipe_completes_the_task_and_does_not_open_it() {
        show()
        swipe(600f)
        await { checked.isNotEmpty() }
        assertEquals(listOf("t1" to true), checked)
        assertEquals(0, opened)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun a_short_swipe_does_nothing() {
        show()
        swipe(40f)
        rule.waitForIdle()
        assertTrue(checked.isEmpty())
        assertEquals(0, opened)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun a_left_swipe_does_nothing_where_nothing_selects() {
        show()
        swipe(-900f)
        rule.waitForIdle()
        assertTrue(checked.isEmpty())
        assertEquals(0, opened)
    }

    // @feature:tasks.selection
    @Test
    fun a_left_swipe_selects_the_task() {
        show(RowSelection(toggle = { picked += it }))
        swipe(-900f)
        await { picked.isNotEmpty() }
        assertEquals(listOf("t1"), picked)
        assertTrue(checked.isEmpty())
        assertEquals(0, opened)
    }

    // @feature:tasks.selection
    @Test
    fun a_row_is_selected_when_the_cores_selection_has_it() {
        show(RowSelection(setOf("t1"), toggle = { picked += it }))
        rule.onNodeWithTag("swipe").assertIsSelected()
    }

    // @feature:tasks.selection
    @Test
    fun a_row_the_selection_does_not_have_is_not_selected() {
        show(RowSelection(setOf("other"), toggle = { picked += it }))
        rule.onNodeWithTag("swipe").assertIsNotSelected()
    }

    // @feature:tasks.selection
    @Test
    fun a_long_press_selects_the_task_and_does_not_open_it() {
        show(RowSelection(toggle = { picked += "toggle:$it" }, hold = { picked += it }))
        rule.onNodeWithTag("task-t1").performTouchInput { longClick(Offset(300f, 20f)) }
        await { picked.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf("t1"), picked)
        assertEquals(0, opened)
        assertTrue(checked.isEmpty())
    }

    // @feature:tasks.selection
    @Test
    fun a_tap_still_opens_the_task() {
        show(RowSelection(toggle = { picked += "toggle:$it" }, hold = { picked += it }))
        rule.onNodeWithTag("task-t1").performTouchInput {
            down(Offset(300f, 20f))
            up()
        }
        await { opened > 0 }
        assertTrue(picked.isEmpty())
    }

    // @feature:tasks.selection
    @Test
    fun a_long_press_on_the_checkbox_does_not_select() {
        show(RowSelection(toggle = { picked += "toggle:$it" }, hold = { picked += it }))
        rule.onNodeWithTag("task-t1").performTouchInput { longClick(Offset(30f, 20f)) }
        rule.waitForIdle()
        assertTrue(picked.isEmpty())
    }

    // @feature:tasks.selection
    @Test
    fun no_pick_box_while_nothing_is_selected() {
        show(RowSelection(toggle = { picked += it }, hold = { picked += "hold:$it" }))
        rule.onAllNodes(hasTestTag("pick-t1")).assertCountEquals(0)
    }

    // @feature:tasks.selection
    @Test
    fun while_selecting_the_pick_box_picks_the_task_and_does_not_open_it() {
        show(RowSelection(setOf("other"), toggle = { picked += it }, hold = { picked += "hold:$it" }))
        rule.onNodeWithTag("pick-t1").assertIsOff().performClick()
        await { picked.isNotEmpty() }
        assertEquals(listOf("t1"), picked)
        assertEquals(0, opened)
    }

    // @feature:tasks.selection
    @Test
    fun a_picked_rows_pick_box_is_on() {
        show(RowSelection(setOf("t1"), toggle = { picked += it }))
        rule.onNodeWithTag("pick-t1").assertIsOn()
    }

    // @feature:tasks.selection
    @Test
    fun a_long_press_on_the_pick_box_is_no_hold() {
        show(RowSelection(setOf("other"), toggle = { picked += it }, hold = { picked += "hold:$it" }))
        rule.onNodeWithTag("pick-t1").performTouchInput { longClick(center) }
        rule.waitForIdle()
        assertTrue(picked.none { it.startsWith("hold:") })
    }

    // @feature:tasks.swipe-actions
    @Test
    fun a_swipe_from_the_checkbox_is_not_a_swipe() {
        show()
        swipe(600f, fromX = 30f)
        rule.waitForIdle()
        assertTrue(checked.isEmpty())
    }

    private val lifts = mutableListOf<String>()

    private fun showDraggable() {
        val drag = RowDrag(can = { true }, start = { lifts += "start:$it" }, move = {}, end = { lifts += "end:$it" })
        rule.setContent {
            EnsydoTheme {
                val ui = remember { Chrome() }
                CompositionLocalProvider(LocalRowSelection provides RowSelection(hold = { picked += it }), LocalRowDrag provides drag) {
                    Box(Modifier.fillMaxWidth()) {
                        SwipeRow(task, ui, { t, d -> checked += t.id to d }, Modifier.testTag("swipe")) {
                            TaskRow(task, ui, onOpen = { opened++ }, onCheck = { t, d -> checked += t.id to d })
                        }
                    }
                }
            }
        }
    }

    // @feature:tasks.move
    @Test
    fun on_a_page_that_takes_drops_a_held_row_lifts_and_let_go_still_is_selected() {
        showDraggable()
        rule.onNodeWithTag("task-t1").performTouchInput { longClick(Offset(300f, 20f)) }
        rule.waitForIdle()
        assertEquals(listOf("start:t1", "end:false"), lifts)
        assertEquals(listOf("t1"), picked)
        assertEquals(0, opened)
    }

    // @feature:tasks.move
    @Test
    fun a_held_row_moved_and_let_go_drops_and_is_not_selected() {
        showDraggable()
        rule.onNodeWithTag("task-t1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 80f))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("start:t1", "end:true"), lifts)
        assertTrue(picked.isEmpty())
        assertEquals(0, opened)
    }
}
