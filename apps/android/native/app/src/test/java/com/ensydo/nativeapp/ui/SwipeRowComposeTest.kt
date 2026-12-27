package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.down
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.test.up
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A swipe on a task row, on Robolectric with the real row. */
class SwipeRowComposeTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Call the dentist", false, "inbox")
    private val checked = mutableListOf<Pair<String, Boolean>>()
    private var opened = 0
    private val picked = mutableListOf<String>()

    private val trashed = mutableListOf<String>()
    private val started = mutableListOf<Pair<String, Int>>()
    private val dated = mutableListOf<String>()
    private val menus = mutableListOf<String>()

    /** The Settings screen's `swipes` as the core publishes them (the defaults: a note can't be completed). */
    private fun published(task: RowSwipe = RowSwipe("complete", "select"), note: RowSwipe = RowSwipe("none", "select")) =
        SettingsModel(swipes = mapOf("task" to task, "note" to note))

    private fun show(selection: RowSelection = RowSelection(), synced: SettingsModel = published(), task: TaskRow = this.task) {
        rule.setContent {
            EnsydoTheme {
                val ui = remember { Chrome() }
                val writes = remember { RowWrites(trash = { trashed += it }, startIn = { id, d -> started += id to d }, pickDate = { dated += it }, menu = { menus += it.id }) }
                CompositionLocalProvider(LocalRowSelection provides selection, LocalSynced provides synced, LocalRowWrites provides writes) {
                    Box(Modifier.fillMaxWidth()) {
                        SwipeRow(task, ui, { t, d -> checked += t.id to d }, Modifier.testTag("swipe")) {
                            TaskRow(task, ui, onOpen = { opened++ }, onCheck = { t, d -> checked += t.id to d })
                        }
                    }
                }
            }
        }
    }

    // @feature:tasks.context-menu
    @OptIn(ExperimentalTestApi::class)
    @Test
    fun a_right_click_opens_the_rows_menu_and_nothing_else() {
        show(RowSelection(toggle = { picked += it }, hold = { picked += it }))
        rule.onNodeWithTag("swipe").performMouseInput { rightClick(center) }
        await { menus.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf("t1"), menus)
        assertEquals("the card isn't opened as by a tap", 0, opened)
        assertTrue("not held and selected", picked.isEmpty())
        assertTrue(checked.isEmpty())
    }

    // @feature:tasks.context-menu
    @Test
    fun a_right_click_on_a_picked_row_opens_the_selections_menu() {
        var selectionMenus = 0
        show(RowSelection(picked = setOf("t1"), toggle = { picked += it }, menu = { selectionMenus++ }, hold = { picked += it }))
        rule.onNodeWithTag("swipe").performMouseInput { rightClick(center) }
        await { selectionMenus > 0 }
        rule.waitForIdle()
        assertEquals(1, selectionMenus)
        assertTrue("not the one task's menu", menus.isEmpty())
        assertEquals(0, opened)
        assertTrue("the selection stays as it is", picked.isEmpty())
    }

    // @feature:settings.swipe-actions
    @Test
    fun each_direction_does_what_the_synced_settings_set() {
        show(synced = published(task = RowSwipe("delete", "tomorrow")))
        swipe(600f)
        await { trashed.isNotEmpty() }
        assertEquals(listOf("t1"), trashed)
        swipe(-900f)
        await { started.isNotEmpty() }
        assertEquals(listOf("t1" to 1), started)
        assertTrue(checked.isEmpty())
        assertEquals(0, opened)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun on_a_done_task_the_action_says_it_unticks() {
        show(task = task.copy(done = true))
        val said = rule.onNodeWithTag("task-t1").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.CustomActions].map { it.label }
        assertEquals(listOf("Mark as not done"), said)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun the_label_stays_what_was_done_while_the_row_slides_back() {
        var shown by mutableStateOf(task.copy(done = true))
        rule.setContent {
            EnsydoTheme {
                val ui = remember { Chrome() }
                CompositionLocalProvider(LocalSynced provides published()) {
                    SwipeRow(shown, ui, { t, d -> shown = t.copy(done = d) }) { TaskRow(shown, ui, onOpen = {}, onCheck = { _, _ -> }) }
                }
            }
        }
        rule.mainClock.autoAdvance = false
        swipe(600f)
        rule.mainClock.advanceTimeBy(64)
        assertEquals(false, shown.done)
        rule.onAllNodesWithText("Mark as not done", useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithText("Mark as done", useUnmergedTree = true).assertCountEquals(0)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onAllNodesWithText("Mark as not done", useUnmergedTree = true).assertCountEquals(0)
    }

    // @feature:settings.swipe-actions
    @Test
    fun today_starts_it_today_and_nothing_does_nothing() {
        show(synced = published(task = RowSwipe("today", "none")))
        swipe(-900f)
        rule.waitForIdle()
        assertTrue(started.isEmpty() && trashed.isEmpty() && checked.isEmpty())
        swipe(600f)
        await { started.isNotEmpty() }
        assertEquals(listOf("t1" to 0), started)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun pick_date_opens_its_date_picker_and_menu_its_menu() {
        show(synced = published(task = RowSwipe("date", "menu")))
        swipe(600f)
        await { dated.isNotEmpty() }
        assertEquals(listOf("t1"), dated)
        swipe(-900f)
        await { menus.isNotEmpty() }
        assertEquals(listOf("t1"), menus)
        assertTrue(checked.isEmpty() && trashed.isEmpty() && started.isEmpty())
        assertEquals(0, opened)
    }

    // @feature:settings.swipe-actions
    @Test
    fun a_note_swipes_as_the_core_worked_out_for_notes() {
        // The core gives a note `none` where the task's choice doesn't fit it (Mark as done).
        show(synced = published(task = RowSwipe("complete", "select"), note = RowSwipe("none", "delete")), task = task.copy(kind = "note"))
        swipe(600f)
        rule.waitForIdle()
        assertTrue(checked.isEmpty())
        swipe(-900f)
        await { trashed.isNotEmpty() }
        assertEquals(listOf("t1"), trashed)
        assertEquals(0, opened)
    }

    // @feature:settings.swipe-actions
    @Test
    fun no_swipes_before_the_core_has_published_them() {
        show(synced = SettingsModel())
        swipe(600f)
        rule.waitForIdle()
        assertTrue(checked.isEmpty())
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
        rule.onNodeWithTag("task-t1").assertIsSelected()
    }

    // @feature:tasks.selection
    @Test
    fun a_row_the_selection_does_not_have_is_not_selected() {
        show(RowSelection(setOf("other"), toggle = { picked += it }))
        rule.onNodeWithTag("task-t1").assertIsNotSelected()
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

    // One rule for every row (dZMelzwY): selected only when let go without moving, never while the
    // finger is still on it; a hold that moves on selects nothing (here no drag takes it).
    // @feature:tasks.selection
    @Test
    fun a_long_press_selects_only_when_let_go_without_moving() {
        show(RowSelection(toggle = { picked += "toggle:$it" }, hold = { picked += it }))
        rule.onNodeWithTag("task-t1").performTouchInput { down(Offset(300f, 20f)) }
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("not selected while held", picked.isEmpty())
        rule.onNodeWithTag("task-t1").performTouchInput {
            moveBy(Offset(0f, 80f))
            up()
        }
        rule.waitForIdle()
        assertTrue("moved after the hold: nothing selected", picked.isEmpty())
        assertEquals(0, opened)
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

    /** One box on a row while selecting, where the check box was: two looked alike (8bD84R6A). */
    // @feature:tasks.selection
    @Test
    fun the_pick_box_takes_the_checkboxs_place() {
        show(RowSelection(setOf("other"), toggle = { picked += it }))
        rule.onAllNodes(hasTestTag("check-t1")).assertCountEquals(0)
        val row = rule.onNodeWithTag("task-t1").getBoundsInRoot()
        assertTrue(rule.onNodeWithTag("pick-t1").getBoundsInRoot().right < row.left + 60.dp)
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

    /** Its end too, where the pick box once was (8bD84R6A). */
    // @feature:tasks.selection
    @Test
    fun while_selecting_a_long_press_at_the_rows_end_is_a_hold() {
        show(RowSelection(setOf("other"), toggle = { picked += it }, hold = { picked += "hold:$it" }))
        rule.onNodeWithTag("task-t1").performTouchInput { longClick(Offset(right - 20f, centerY)) }
        rule.waitForIdle()
        assertEquals(listOf("hold:t1"), picked)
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
        val drag = RowDrag(can = { true }, start = { lifts += "start:$it" }, move = {}, end = { drops, _ -> lifts += "end:$drops" })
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

    /** Rows in a list that scrolls, as every page has them; [steps] is one finger's steps from the third row on. */
    private fun onAScrollingList(steps: androidx.compose.ui.test.TouchInjectionScope.() -> Unit): LazyListState {
        val list = LazyListState()
        val drag = RowDrag(can = { true }, start = { lifts += "start:$it" }, move = {}, end = { drops, _ -> lifts += "end:$drops" })
        rule.setContent {
            PhoneTouch { EnsydoTheme {
                val ui = remember { Chrome() }
                CompositionLocalProvider(
                    LocalRowSelection provides RowSelection(toggle = { picked += "toggle:$it" }, hold = { picked += it }),
                    LocalRowDrag provides drag,
                    LocalSynced provides published(),
                ) {
                    LazyColumn(Modifier.fillMaxWidth().height(300.dp).testTag("rows"), list) {
                        items(40) { i ->
                            val row = task.copy(id = "t$i")
                            SwipeRow(row, ui, { t, d -> checked += t.id to d }) {
                                TaskRow(row, ui, onOpen = { opened++ }, onCheck = { t, d -> checked += t.id to d })
                            }
                        }
                    }
                }
            } }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("rows").performTouchInput {
            down(Offset(300f, 150.dp.toPx()))
            steps()
            up()
        }
        rule.waitForIdle()
        return list
    }

    private fun nothingHappened() {
        assertTrue("lifted: $lifts", lifts.isEmpty())
        assertTrue("picked: $picked", picked.isEmpty())
        assertTrue("checked: $checked", checked.isEmpty())
        assertEquals(0, opened)
    }

    // The row moves along under the finger once the list scrolls: that's no finger held still.
    // @feature:tasks.move
    @Test
    fun a_very_slow_scroll_is_no_hold() {
        val list = onAScrollingList { repeat(80) { moveBy(Offset(0f, -1f), delayMillis = 16) } }
        assertTrue("scrolled", list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 20)
        nothingHappened()
    }

    // @feature:tasks.move
    @Test
    fun a_scroll_that_stops_with_the_finger_down_is_no_hold() {
        val list = onAScrollingList {
            // Just past the list's own slop, within the row's.
            repeat(9) { moveBy(Offset(0f, -1.dp.toPx()), delayMillis = 16) }
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 200)
            moveBy(Offset.Zero)
        }
        assertTrue("scrolled", list.firstVisibleItemScrollOffset > 0)
        nothingHappened()
    }

    // @feature:tasks.swipe-actions
    @Test
    fun a_slow_scroll_that_drifts_sideways_is_no_swipe() {
        onAScrollingList {
            repeat(40) { moveBy(Offset(0f, -1.dp.toPx()), delayMillis = 8) }
            repeat(40) { moveBy(Offset(6.dp.toPx(), 0f), delayMillis = 8) }
        }
        nothingHappened()
    }
}
