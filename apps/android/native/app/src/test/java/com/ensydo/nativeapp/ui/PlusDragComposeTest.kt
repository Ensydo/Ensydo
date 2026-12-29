package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.addedFromJson
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assert
import androidx.compose.foundation.pager.rememberPagerState
import org.json.JSONObject
import com.ensydo.nativeapp.screens.calendar.HOUR
import com.ensydo.nativeapp.screens.calendar.CALENDAR_PAGES
import com.ensydo.nativeapp.screens.calendar.CALENDAR_CENTRE
import com.ensydo.nativeapp.screens.calendar.CalendarContent
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.CalendarModel
import com.ensydo.nativeapp.screens.calendar.CalendarDaysModel
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.TodayGroup
import com.ensydo.nativeapp.screens.today.TodayModel
import com.ensydo.nativeapp.screens.today.TodaySection
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** + dragged from the bar into a list's page (KJbfjQuW): the outline's two spots, the targets, the edges. */
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PlusDragComposeTest : NotesComposeTest() {
    private val ui = Chrome()
    private lateinit var state: LazyListState
    private var dev by mutableStateOf(DevState())
    private var taps = 0
    private var opened = 0

    private fun row(id: String, title: String = id, depth: Int = 0, plus: Boolean = true) = PartRow(TaskRow(id, title, false, "work"), depth, plus = plus && depth == 0)

    private val list = sampleList.copy(
        parts = listOf(
            ListPart("pinned", PartHead.Pinned, listOf(row("p1", "Prepare the quarterly review", plus = false)), 1),
            ListPart("none", null, listOf(row("n1", "Reply to the landlord")), 1),
            ListPart("sec:s1", PartHead.Section("s1", "This week", first = true), listOf(row("a1", "Book the venue"), row("a2", "Confirm the caterer", 1), row("a3", "Send the invitations")), 2),
            ListPart("sec:s3", PartHead.Section("s3", "Someday", last = true, plus = true), emptyList(), 0),
        ),
    )

    private fun page(model: ListModel = list, shape: BarShape = BarShape.Own, route: Route = Route.List("work")) = onPage(shape, route) {
        ListContent(
            ScreenState.Ready(model), emptySet(), ui, PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", state,
            { opened++ }, { _, _ -> }, {}, {}, {}, {}, {},
        )
    }

    /** [content] with the bar over it. */
    private fun onPage(shape: BarShape, route: Route, content: @Composable () -> Unit) {
        ui.plusDropsOn(route)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalBarShape provides shape, LocalDev provides dev) {
                    Box(Modifier.fillMaxSize().endsPlusDemo(ui).background(LocalColors.current.background)) {
                        val scope = rememberCoroutineScope()
                        state = rememberLazyListState()
                        content()
                        BarLayer(
                            ui = ui,
                            cards = remember { BarCardState(scope) },
                            current = 1,
                            barAlpha = 1f,
                            barSink = 0f,
                            onPlace = { _, _ -> },
                            onSearchAgain = {},
                            onNewTask = { taps++ },
                            onHoldPick = {},
                            browse = {},
                            search = {},
                        )
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    /** Presses + and drags it over [points] (the root's px), held there. */
    private fun drag(first: Offset, then: Offset? = null) {
        val plus = bounds("new-task")
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            for (p in listOfNotNull(first, then)) {
                moveTo(center + (p - plus.center) / 2f)
                moveTo(center + p - plus.center)
            }
        }
        rule.waitForIdle()
    }

    /** Lets go. */
    private fun drop() {
        rule.onNodeWithTag("new-task").performTouchInput { up() }
        rule.waitForIdle()
    }

    /** The menu a hold left open doesn't stand over the drag that follows it. */
    // @feature:tasks.add-drag-plus
    @Test
    fun dragging_closes_the_menu_of_a_hold() {
        page()
        rule.runOnIdle { ui.holdMenu = true }
        rule.waitForIdle()
        drag(Offset(200f, bounds("task-a3").top + 2f))
        assertEquals(false, ui.holdMenu)
        drop()
        assertTrue("${ui.card?.beside}", ui.card?.beside != null)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun between_two_tasks_it_adds_a_task_there_or_a_note_on_the_right() {
        page()
        val a3 = bounds("task-a3")
        drag(Offset(200f, a3.top + 2f))
        rule.onNodeWithTag("add-drop-task").assertIsSelected()
        // The outline is in the room between them, under the subtask.
        val outline = bounds("plus-drop")
        assertEquals(a3.top, outline.top, 3f)
        assertEquals(a3.top, plusSpots(ui.plusBounds, ui.plusHeads, ui.subBounds).getValue(PlusSpot.Next(Beside("a1", before = false))), 3f)
        drop()
        // (Right below a task's subtasks is as right above the next task.)
        assertTrue("${ui.card?.beside}", ui.card?.beside in listOf(Beside("a1", before = false), Beside("a3", before = true)))
        assertEquals(false, ui.card?.note)

        drag(Offset(1100f, a3.bottom + 4f))
        rule.onNodeWithTag("add-drop-note").assertIsSelected()
        drop()
        assertEquals(Beside("a3", before = false), ui.card?.beside)
        assertEquals(true, ui.card?.note)
        assertEquals(0, taps)
    }

    /** With the rows further in (nmQasenk) the outline is as wide as they are, and New note's share ends with them. */
    // @feature:tasks.add-drag-plus
    @Test
    fun with_a_side_margin_the_outline_is_as_wide_as_the_rows() {
        dev = dev.withValue(DevSwitches.ListMargin, 32)
        page()
        val a3 = bounds("task-a3")
        assertEquals(24.dpx, a3.left, 1.5f)
        val split = 16.dpx + (bounds("tasks").width - 32.dpx) * TASK_SHARE
        drag(Offset(split - 4.dpx, a3.top + 2f))
        rule.onNodeWithTag("add-drop-task").assertIsSelected()
        // (The tags are on what's inside the outline's 8 dp.)
        assertEquals(a3.left + 8.dpx, bounds("add-drop-task").left, 1.5f)
        assertEquals(a3.right - 8.dpx, bounds("add-drop-note").right, 1.5f)
        drag2(Offset(split + 4.dpx, a3.top + 2f))
        rule.onNodeWithTag("add-drop-note").assertIsSelected()
        drop()
        assertEquals(true, ui.card?.note)
    }

    /** The rows move while + stays at the same spot between them (the list's last bit of scrolling at an edge): the outline goes with its gap. */
    // @feature:tasks.add-drag-plus
    @Test
    fun the_outline_stays_in_its_gap_when_the_rows_move_under_a_still_finger() {
        page(list.copy(parts = listOf(ListPart("sec:s1", PartHead.Section("s1", "This week", first = true), (1..40).map { row("t$it", "Task $it") }, 40))))
        drag(Offset(200f, bounds("tasks").center.y))
        val spot = ui.plus.drop?.spot
        assertNotNull(spot)
        val before = bounds("plus-drop").top
        rule.runOnIdle { state.dispatchRawDelta(40f) }
        rule.waitForIdle()
        assertEquals("the same spot", spot, ui.plus.drop?.spot)
        assertEquals(before - 40f, bounds("plus-drop").top, 3f)
        drop()
    }

    /** The rows below the gap are lower: over the gap the spot stays, however the finger came. */
    // @feature:tasks.add-drag-plus
    @Test
    fun over_the_gap_the_spot_stays() {
        page()
        val n1 = bounds("task-n1")
        drag(Offset(200f, n1.bottom + 2f))
        val at = ui.plus.drop?.spot
        assertNotNull(at)
        drag2(Offset(200f, n1.bottom + 40.dpx))
        assertEquals(at, ui.plus.drop?.spot)
        drop()
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_section_pinned_and_an_empty_list_take_it() {
        page()
        drag(Offset(200f, bounds("section-sec:s3").center.y))
        drop()
        assertEquals("s3", ui.card?.section)
        ui.card = null
        drag(Offset(200f, bounds("task-p1").bottom - 2f))
        drop()
        assertEquals(true, ui.card?.pinned)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_list_takes_it_anywhere() {
        page(list.copy(parts = emptyList(), doneCount = 0))
        drag(Offset(200f, 900f))
        rule.onNodeWithTag("plus-drop").assertExists()
        drop()
        assertNotNull(ui.card)
        assertNull(ui.card?.beside)
        assertEquals(false, ui.card?.inbox)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun back_where_it_was_cancels_and_the_inbox_target_adds_to_the_inbox() {
        page()
        val home = bounds("new-task").center
        val list = Offset(200f, bounds("task-a3").center.y)
        drag(list, home)
        rule.onNodeWithTag("add-drop-cancel").assertIsSelected()
        rule.onNodeWithTag("plus-drop").assertDoesNotExist()
        drop()
        assertNull(ui.card)
        assertEquals("a cancelled drag is no tap", 0, taps)

        drag(list)
        drag2(bounds("add-drop-inbox").center)
        rule.onNodeWithTag("add-drop-inbox").assertIsSelected()
        drop()
        assertEquals(true, ui.card?.inbox)
        assertNull(ui.card?.beside)
    }

    /** The system takes the touch (a call, the back gesture), or + goes from the page under the finger: nothing is added and nothing stays. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_drag_the_system_takes_adds_nothing() {
        page()
        drag(Offset(200f, bounds("task-a3").center.y))
        assertNotNull(ui.plus.drop)
        rule.onNodeWithTag("new-task").performTouchInput { cancel() }
        rule.waitForIdle()
        assertNull(ui.card)
        assertEquals(0, taps)
        assertNull(ui.plus.at)
        rule.onNodeWithTag("plus-drop").assertDoesNotExist()
    }

    /** Below a task with completed ones shown under it is right below it, not below them. */
    // @feature:tasks.add-drag-plus
    @Test
    fun completed_tasks_shown_in_place_arent_its_subtasks() {
        page(list.copy(parts = listOf(ListPart("none", null, listOf(row("o1"), row("d1", plus = false), row("d2", plus = false), row("o2")), 2))))
        drag(Offset(200f, bounds("task-o1").bottom + 2f))
        assertEquals(bounds("task-o1").bottom, bounds("plus-drop").top, 3f)
        drop()
        assertEquals(Beside("o1", before = false), ui.card?.beside)
    }

    /** A drag that went nowhere adds as a tap does (the web once added nothing: GEoCwgAS). */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_short_drag_or_one_along_the_bar_adds_as_a_tap() {
        page()
        val home = bounds("new-task").center
        drag(home + Offset(-15.dpx, 0f))
        drop()
        assertEquals(1, taps)
        drag(home + Offset(-90.dpx, 4.dpx))
        drop()
        assertEquals(2, taps)
        assertNull(ui.card)
    }

    /** On the Inbox's page there's no Inbox target. */
    // @feature:tasks.add-drag-plus
    @Test
    fun the_inbox_page_has_no_inbox_target_and_the_new_bar_drags_too() {
        page(shape = BarShape.Five, route = Route.Inbox)
        drag(Offset(200f, bounds("task-a3").bottom + 2f))
        rule.onNodeWithTag("add-drop-inbox").assertDoesNotExist()
        rule.onNodeWithTag("add-drop-cancel").assertExists()
        drop()
        assertEquals(Beside("a3", before = false), ui.card?.beside)
    }

    private fun task(id: String, done: Boolean = false) = TaskRow(id, id, done, "work")

    /** On Today + adds in the group of the rows it's dropped by, a task wherever the finger is: a note has no date. */
    // @feature:tasks.add-drag-plus
    @Test
    fun today_takes_it_into_the_group() {
        val today = TodayModel(
            "2026-12-16",
            listOf(
                TodayGroup("overdue", TodaySection.Overdue, null, listOf(task("late"))),
                TodayGroup("list:work", TodaySection.List, "Work", listOf(task("w1"), task("w2"))),
                TodayGroup("evening", TodaySection.Evening, null, listOf(task("eve"))),
                TodayGroup("done", TodaySection.Done, null, listOf(task("over", done = true))),
            ),
        )
        onPage(BarShape.Five, Route.Today) { TodayContent(ScreenState.Ready(today), ui, state, {}, { _, _ -> }, now = 0L) }
        fun dropAt(y: Float): Beside? {
            drag(Offset(1100f, y))
            rule.onNodeWithTag("add-drop-note").assertDoesNotExist()
            drop()
            assertEquals(false, ui.card?.note)
            return ui.card?.beside
        }
        val work = dropAt(bounds("task-w2").top + 2f)
        assertEquals(PlusGroup("list", listId = "work"), work?.group)
        assertTrue("$work", work?.copy(group = null) in listOf(Beside("w1", before = false), Beside("w2", before = true)))
        assertEquals(Beside("late", before = true, PlusGroup("overdue")), dropAt(bounds("task-late").top + 4f))
        assertEquals(Beside("eve", before = false, PlusGroup("evening")), dropAt(bounds("task-eve").bottom - 4f))
        // Completed takes none: the nearest row that does.
        assertEquals("eve", dropAt(bounds("task-over").bottom)?.id)
    }

    /** On Upcoming it goes to the day of the rows it's dropped by. */
    // @feature:tasks.add-drag-plus
    @Test
    fun upcoming_takes_it_onto_the_day() {
        val model = sampleUpcoming.copy(
            parts = listOf(
                ListPart("day:2026-12-17", PartHead.Group("day", "2026-12-17", 1, 0, null, null), listOf(PartRow(task("d1"), 0)), 1),
                ListPart("later", PartHead.Group("later", null, 0, 0, null, null), listOf(PartRow(task("l1"), 0)), 1),
            ),
        )
        onPage(BarShape.Five, Route.Upcoming) { UpcomingContent(ScreenState.Ready(model), ui, state, {}, { _, _ -> }, now = 0L) }
        drag(Offset(200f, bounds("task-d1").bottom - 2f))
        drop()
        assertEquals(Beside("d1", before = false, PlusGroup("day", date = "2026-12-17")), ui.card?.beside)
        drag(Offset(200f, bounds("task-l1").top + 2f))
        drop()
        assertEquals(Beside("l1", before = true, PlusGroup("later")), ui.card?.beside)
    }

    /** A list grouped another way takes it into the row's group. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_list_by_priority_takes_it_into_the_group() {
        val high = PartHead.Group("priority", null, 0, 3, null, null)
        page(list.copy(parts = listOf(ListPart("priority:3", high, listOf(row("h1", plus = false), row("h2", plus = false)), 2))))
        drag(Offset(200f, bounds("task-h2").bottom - 2f))
        drop()
        assertEquals(Beside("h2", before = false, PlusGroup("priority", priority = 3)), ui.card?.beside)
    }

    /** In a list by date a day takes a task, no note (it has no date); No date takes both. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_day_of_a_list_takes_no_note() {
        val day = PartHead.Group("day", "2026-12-17", 1, 0, null, null)
        val none = PartHead.Group("noDate", null, 0, 0, null, null)
        page(list.copy(parts = listOf(ListPart("day:2026-12-17", day, listOf(row("d1", plus = false)), 1), ListPart("noDate", none, listOf(row("x1", plus = false)), 1))))
        drag(Offset(1100f, bounds("task-d1").bottom - 2f))
        rule.onNodeWithTag("add-drop-note").assertDoesNotExist()
        drop()
        assertEquals(false, ui.card?.note)
        drag(Offset(1100f, bounds("task-x1").bottom - 2f))
        rule.onNodeWithTag("add-drop-note").assertIsSelected()
        drop()
        assertEquals(true, ui.card?.note)
    }

    /** The Notes view makes notes alone: New note is the one spot, wherever the finger is (GiCPzQ4c). */
    // @feature:notes.view
    @Test
    fun the_notes_view_offers_only_new_note() {
        page(route = Route.View(Route.ViewKind.Notes))
        drag(Offset(200f, bounds("task-a3").top + 2f))
        rule.onNodeWithTag("add-drop-note").assertIsSelected()
        rule.onNodeWithTag("add-drop-task").assertDoesNotExist()
        drop()
        assertEquals(true, ui.card?.note)
    }

    /** Where the page takes no +, TalkBack doesn't offer it either. */
    // @feature:tasks.add-drag-plus
    @Test
    fun assigned_to_me_offers_no_add_below() {
        page(route = Route.View(Route.ViewKind.Assigned))
        assertTrue(rule.onNodeWithTag("task-n1").fetchSemanticsNode().config[SemanticsActions.CustomActions].none { it.label == "Add a task below" })
    }

    /** Near the header or the bar the list scrolls under it, and it lands by the rows that came. */
    // @feature:tasks.add-drag-plus
    @Test
    fun the_list_scrolls_near_its_edges() {
        page(list.copy(parts = listOf(ListPart("none", null, (0 until 300).map { row("r$it", "Task $it") }, 300))))
        rule.mainClock.autoAdvance = false
        val home = bounds("new-task")
        dragNow(Offset(200f, home.top - 20f), Offset(200f, home.bottom))
        rule.mainClock.advanceTimeBy(1500)
        val down = state.firstVisibleItemIndex
        assertTrue("scrolled down to $down", down > 5)
        dragNow2(Offset(200f, 500f + 72.dpx * 2))
        rule.mainClock.advanceTimeBy(300)
        val still = state.firstVisibleItemIndex to state.firstVisibleItemScrollOffset
        rule.mainClock.advanceTimeBy(300)
        assertEquals("stays in the middle", still, state.firstVisibleItemIndex to state.firstVisibleItemScrollOffset)
        val beside = (ui.plus.drop?.spot as PlusSpot.Next).beside.id.removePrefix("r").toInt()
        assertTrue("$beside is in sight", beside >= state.firstVisibleItemIndex - 4)
        dragNow2(Offset(200f, 200f))
        rule.mainClock.advanceTimeBy(3000)
        assertTrue("scrolled up", state.firstVisibleItemIndex < down)
        rule.mainClock.autoAdvance = true
        drop()
    }

    /** A screen reader adds below a task from its actions. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_rows_action_adds_a_task_below_it() {
        page()
        val action = rule.onNodeWithTag("task-n1").fetchSemanticsNode().config[SemanticsActions.CustomActions].first { it.label == "Add a task below" }
        rule.runOnIdle { action.action() }
        assertEquals(Beside("n1", before = false), ui.card?.beside)
        assertTrue(rule.onNodeWithTag("task-a2").fetchSemanticsNode().config[SemanticsActions.CustomActions].none { it.label == "Add a task below" })
    }

    private fun shot(name: String, shape: BarShape, x: Float) {
        page(shape = shape)
        drag(Offset(x, bounds("task-a1").top + 2f))
        rule.onRoot().captureRoboImage("screenshots/$name.png")
        drop()
    }

    @Test
    fun light() = shot("plus-drag-light", BarShape.Own, 500f)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = shot("plus-drag-dark", BarShape.Five, 1080f)

    private val Int.dpx get() = this * rule.density.density

    private fun dragNow(first: Offset, then: Offset) {
        val plus = bounds("new-task")
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            for (p in listOf(first, then)) moveTo(center + p - plus.center)
        }
    }

    /** On to [p], + still held (its bounds move with the finger only as drawn). */
    private fun dragNow2(p: Offset) {
        val plus = bounds("new-task").center
        rule.onNodeWithTag("new-task").performTouchInput { moveTo(center + p - plus) }
        // (The effects see it before the paused clock goes on.)
        rule.runOnIdle {}
    }

    private fun drag2(p: Offset) {
        dragNow2(p)
        rule.waitForIdle()
    }

    private val kept = mutableListOf<Int>()

    /** Three taps of +, and the clock stands still as the third is let go. */
    private fun thirdTap() {
        ui.plusDemo.read(0) { kept += it }
        repeat(2) { tapPlus() }
        rule.mainClock.autoAdvance = false
        tapPlus()
    }

    private fun tapPlus() {
        rule.onNodeWithTag("new-task").performTouchInput { down(center); up() }
        if (rule.mainClock.autoAdvance) rule.waitForIdle()
    }

    /** After the third tap + shows once by itself that it can be dragged: up into the list, where the rows part, and back; nothing is added. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun after_three_taps_it_shows_itself_dragged_once() {
        page()
        thirdTap()
        rule.mainClock.advanceTimeBy(500)
        assertEquals("not at once", false, ui.plusDemo.playing)
        rule.mainClock.advanceTimeBy(1800)
        assertTrue(ui.plusDemo.playing)
        assertNotNull(ui.plus.drop)
        rule.onNodeWithTag("plus-drop").assertExists()
        rule.mainClock.advanceTimeBy(1500)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(false, ui.plusDemo.playing)
        assertNull(ui.plus.at)
        rule.onNodeWithTag("plus-drop").assertDoesNotExist()
        assertNull(ui.card)
        assertEquals(3, taps)
        assertEquals(listOf(1, 2, 3, PlusDemo.DONE), kept)
        repeat(4) { tapPlus() }
        assertEquals("never again", 4, kept.size)
    }

    /** A touch ends it, and does what it does. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun a_touch_ends_the_demo() {
        page()
        thirdTap()
        rule.mainClock.advanceTimeBy(2300)
        assertTrue(ui.plusDemo.playing)
        rule.onNodeWithTag("tasks").performTouchInput { down(topLeft + Offset(4f, 4f)) }
        rule.mainClock.advanceTimeBy(100)
        assertEquals(false, ui.plusDemo.playing)
        assertNull(ui.plus.at)
        assertNull(ui.card)
        rule.onNodeWithTag("tasks").performTouchInput { up() }
        rule.mainClock.autoAdvance = true
    }

    /** The rows below the room are drawn lower than they are: a tap on one of them only ends the demo, it opens no other task. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun a_tap_on_a_row_the_demo_moved_opens_no_other_task() {
        page(list.copy(parts = listOf(ListPart("sec:s1", PartHead.Section("s1", "This week", first = true), (1..12).map { row("t$it", "Task $it") }, 12))))
        val row = bounds("task-t10").center
        thirdTap()
        rule.mainClock.advanceTimeBy(2300)
        val drawn = ui.plusRoom!!.drawnAt(ui, row.y)
        assertTrue("$drawn, laid out at ${row.y}", drawn > row.y + 40.dpx)
        rule.onNodeWithTag("route-list").performTouchInput { down(Offset(row.x, drawn)); up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(false to 0, ui.plusDemo.playing to opened)
        rule.onNodeWithTag("route-list").performTouchInput { down(row); up() }
        rule.waitForIdle()
        assertEquals("back in its place it opens", 1, opened)
    }

    /** Touched while it glides, + goes back and stays there; touched itself, it opens nothing under it. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun a_touch_while_it_glides_ends_it_for_good() {
        page()
        thirdTap()
        while (ui.plus.follow.y > -200f) rule.mainClock.advanceTimeByFrame()
        val at = ui.plus.home.translate(ui.plus.follow).center
        rule.onNodeWithTag("route-list").performTouchInput { down(at) }
        rule.mainClock.advanceTimeBy(200)
        assertEquals(false, ui.plusDemo.playing)
        assertNull(ui.plus.at)
        assertNull(ui.plus.drop)
        rule.onNodeWithTag("route-list").performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertNull(ui.card)
        assertEquals("no task under it opened, none added", 3 to 0, taps to opened)
    }

    /** With tips off, or once it's known on another device, it isn't shown. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun with_tips_off_it_never_plays() {
        page()
        ui.plusDemo.on = false
        ui.plusDemo.read(0) { kept += it }
        repeat(4) { tapPlus() }
        assertEquals(emptyList<Int>(), kept)
        assertEquals(false, ui.plusDemo.due)
    }

    /** The count outlives the app: it's kept on the device. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun the_count_is_kept() {
        val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        rule.setContent { PlusDemoKept(ui.plusDemo, remember { PlusDemoStore.prefs(app) }) }
        rule.waitForIdle()
        await {
            ui.plusDemo.tapped()
            PlusDemoStore.prefs(app).load() > 0
        }
    }

    /** Who has dragged it into the list knows. */
    // @feature:onboarding.plus-drag-demo
    @Test
    fun dragged_before_it_never_plays() {
        page()
        ui.plusDemo.read(2) { kept += it }
        drag(Offset(200f, bounds("task-a3").top + 2f))
        drop()
        ui.card = null
        tapPlus()
        assertEquals(listOf(PlusDemo.DONE), kept)
        assertEquals(false, ui.plusDemo.due)
    }

    private val spots = mutableListOf<CalendarSpot>()
    private val days = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-days.json")!!.readText()))
    private val month = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))

    private var shown by mutableStateOf(true)

    private fun calendar(range: CalendarRange) {
        onPage(BarShape.Five, Route.Calendar) {
            if (shown) CompositionLocalProvider(LocalPlusHost provides ui) {
                CalendarContent(
                    rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                    monthOf = { m -> if (m == null || m == month.month) ScreenState.Ready(month) else ScreenState.Loading },
                    range = range,
                    now = { java.time.LocalTime.of(8, 0) },
                    daysOf = { from -> if (from == null || from == days.from) ScreenState.Ready(days) else ScreenState.Loading },
                    onAdd = { spots += it },
                )
            }
        }
        ui.newTaskAt = { spots += it }
    }

    /** In a wide window too, whatever list was shown before: beside the open task the calendar takes it, over the task nothing. */
    // @feature:tasks.add-drag-plus
    @Test
    fun the_calendar_takes_it_in_a_wide_window() {
        calendar(CalendarRange.ThreeDays)
        val hours = bounds("calendar-hours")
        rule.runOnIdle {
            ui.columns = 2
            ui.listColumn = 0f..hours.left + hours.width * 0.7f
        }
        drag(Offset(hours.left + hours.width * 0.5f, hours.center.y))
        assertNotNull(ui.plus.slot)
        drag2(Offset(hours.left + hours.width * 0.9f, hours.center.y))
        assertNull(ui.plus.slot)
        drop()
        assertEquals(0, spots.size)
        assertEquals(0, taps)
        drag(Offset(hours.left + hours.width * 0.5f, hours.center.y))
        drop()
        assertEquals(1, spots.size)
    }

    /** Over an hour the ghost shows the quarter hour under the finger, and letting go adds there; over the header, nothing. */
    // @feature:tasks.add-drag-plus
    @Test
    fun on_the_calendars_hours_it_adds_at_the_quarter_hour() {
        calendar(CalendarRange.ThreeDays)
        val hours = bounds("calendar-hours")
        val hour = with(rule.density) { HOUR.toPx() }
        // (The grid opens at 6:30: the hours' part in sight starts there.)
        val nine = rule.onAllNodes(hasTestTag("calendar-block") and hasText("Release")).onFirst().fetchSemanticsNode().boundsInRoot.top
        drag(Offset(hours.left + hours.width * 0.5f, nine + hour * 1.72f))
        rule.onNodeWithTag("calendar-drop-ghost").assert(hasAnyDescendant(hasText("New task", substring = true)))
        rule.onNodeWithTag("calendar-plus-time", useUnmergedTree = true).assert(hasText("10:45"))
        drop()
        val spot = spots.single()
        assertEquals(days.days[1].date, spot.date)
        assertEquals(CalendarSpot(days.days[1].date, 10 * 60 + 45, quarter = true), spot)
        // (And the core is told: a tap's spot takes the half hour.)
        assertTrue(addedFromJson(Route.Calendar, null, null, spot, null).getBoolean("quarter"))
        assertEquals(0, taps)
        rule.onAllNodesWithTag("calendar-drop-ghost").assertCountEquals(0)

        // Past the days, above them: nothing is added.
        drag(Offset(hours.center.x, nine), Offset(hours.center.x, 4f))
        rule.onAllNodesWithTag("calendar-drop-ghost").assertCountEquals(0)
        drop()
        assertEquals(1, spots.size)
        assertEquals(0, taps)
        assertNull(ui.card)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun on_the_all_day_row_it_adds_that_day() {
        calendar(CalendarRange.ThreeDays)
        val cell = rule.onAllNodesWithTag("calendar-all-day-cell")[2].fetchSemanticsNode().boundsInRoot
        drag(cell.center)
        drop()
        assertEquals(listOf(CalendarSpot(days.days[2].date, null)), spots)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun on_a_months_day_it_adds_that_day() {
        calendar(CalendarRange.Month)
        val cell = rule.onAllNodesWithTag("calendar-month-day")[10].fetchSemanticsNode().boundsInRoot
        drag(cell.center)
        // (The day reads as one node, its chips in it.)
        rule.onAllNodesWithTag("calendar-drop-chip", useUnmergedTree = true).assertCountEquals(1)
        drop()
        assertEquals(listOf(CalendarSpot(month.weeks[1].days[3].date, null)), spots)
        rule.onAllNodesWithTag("calendar-drop-chip", useUnmergedTree = true).assertCountEquals(0)
    }

    /** A month's last week is beside +: straight along the bar onto one of its days, it goes there; onto the Inbox target, no day takes it. */
    // @feature:tasks.add-drag-plus
    @Test
    fun beside_plus_a_months_day_takes_it_too() {
        calendar(CalendarRange.Month)
        val plus = bounds("new-task")
        val cells = rule.onAllNodesWithTag("calendar-month-day").fetchSemanticsNodes().map { it.boundsInRoot }
        val at = cells.indexOfFirst { plus.center.y > it.top && plus.center.y < it.bottom }
        assertTrue("a week beside +: $plus in ${cells.last()}", at >= 0)
        drag(Offset(cells[at].center.x, plus.center.y))
        assertNotNull(ui.plus.slot)
        drop()
        assertEquals(listOf(CalendarSpot(month.weeks[at / 7].days[at % 7].date, null)), spots)
        assertEquals(0, taps)

        drag(Offset(cells[at].center.x, plus.center.y))
        assertNotNull(ui.plus.slot)
        drag2(ui.plus.inbox!!.center)
        assertNull(ui.plus.slot)
        assertEquals(PlusOver.Inbox, ui.plus.over)
        drop()
        assertEquals(1, spots.size)
    }

    /** The schedule has no hours to drop on: nothing is added, and it's no tap of + either. */
    // @feature:tasks.add-drag-plus
    @Test
    fun on_the_schedule_a_drop_adds_nothing() {
        calendar(CalendarRange.Schedule)
        drag(Offset(500f, 900f))
        drop()
        assertEquals(emptyList<CalendarSpot>(), spots)
        assertEquals(0, taps)
        assertNull(ui.card)
    }

    /** The calendar goes from the screen under the finger: its time goes with it. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_time_doesnt_outlive_the_calendar() {
        calendar(CalendarRange.ThreeDays)
        drag(bounds("calendar-hours").topCenter + Offset(0f, 900f))
        assertNotNull(ui.plus.slot)
        shown = false
        rule.waitForIdle()
        assertNull(ui.plus.slot)
        drop()
        assertEquals(emptyList<CalendarSpot>(), spots)
    }

    /** At the lower edge the hours scroll on under the finger. */
    // @feature:tasks.add-drag-plus
    @Test
    fun near_the_edge_the_hours_scroll() {
        calendar(CalendarRange.ThreeDays)
        val hours = bounds("calendar-hours")
        val plus = bounds("new-task")
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            moveTo(center + Offset(-600f, -400f))
            moveTo(center + Offset(hours.left + 100f - plus.center.x, 0f))
        }
        rule.mainClock.advanceTimeBy(100)
        val before = ui.plus.slot!!.minute!!
        rule.mainClock.advanceTimeBy(600)
        assertTrue("$before to ${ui.plus.slot}", ui.plus.slot!!.minute!! > before + 30)
        rule.mainClock.autoAdvance = true
        drop()
    }

    /** TalkBack: an hour has a new task as an action. */
    // @feature:tasks.add-drag-plus
    @Test
    fun talkback_adds_at_an_hour_without_dragging() {
        calendar(CalendarRange.ThreeDays)
        val label = rule.onAllNodesWithTag("calendar-hour-label")[8].fetchSemanticsNode()
        val add = label.config[SemanticsActions.CustomActions].last()
        assertTrue(add.label, add.label.startsWith("Add a task at 9"))
        rule.runOnIdle { add.action() }
        assertEquals(listOf(CalendarSpot(days.days[2].date, 9 * 60)), spots)
    }

    /** TalkBack: and a day of the month. */
    // @feature:tasks.add-drag-plus
    @Test
    fun talkback_adds_on_a_months_day_without_dragging() {
        calendar(CalendarRange.Month)
        val add = rule.onAllNodesWithTag("calendar-month-day")[10].fetchSemanticsNode().config[SemanticsActions.CustomActions].single()
        assertEquals("New task", add.label)
        rule.runOnIdle { add.action() }
        assertEquals(listOf(CalendarSpot(month.weeks[1].days[3].date, null)), spots)
    }
}
