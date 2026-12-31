package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.screens.area.sampleAreaList
import com.ensydo.nativeapp.screens.area.AreaListContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.view.tagHead
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.GroupHead
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineEditorHost
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.RoutinesContent
import com.ensydo.nativeapp.screens.routines.RoutinesModel
import com.ensydo.nativeapp.screens.routines.RoutinesView
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleTodayWithRoutines
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** + dragged among routines, in Today and on their page: a new routine there, not a task. */
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-mdpi")
class PlusRoutineTest : NotesComposeTest() {
    private val ui = Chrome()
    private val opened = mutableListOf<RoutineEditing.New>()
    private var page by mutableStateOf(sampleRoutines)
    private var today by mutableStateOf(sampleTodayWithRoutines)
    private var folded by mutableStateOf(emptySet<String>())
    private var taps = 0
    private val editor = RoutineEditorHost(object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) = Unit
    })

    private fun onPage(route: Route, content: @Composable () -> Unit) {
        // (As App.kt has it.)
        editor.opened = { opened += it as RoutineEditing.New; ui.routineOpened(it) }
        editor.ended = ui::routineEnded
        ui.openRoutineEditor = editor::open
        ui.plusDropsOn(route)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalPlusHost provides ui) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        val scope = rememberCoroutineScope()
                        content()
                        BarLayer(
                            ui = ui, cards = remember { BarCardState(scope) }, current = 1, barAlpha = 1f, barSink = 0f,
                            onPlace = {}, onNewTask = { taps++ }, onHoldPick = {}, browse = {},
                        )
                    }
                }
            }
        }
        step(100)
    }

    private fun routines(view: RoutinesView = RoutinesView.Table) {
        page = if (view == RoutinesView.Table) sampleRoutines else sampleRoutines(view)
        onPage(Route.Routines) {
            RoutinesContent(
                ScreenState.Ready(page), ui, rememberLazyListState(), onView = {},
                folded = folded, onToggleFold = { folded = if (it in folded) folded - it else folded + it },
            ) {}
        }
    }

    private fun todays(circles: Boolean) = onPage(Route.Today) {
        TodayContent(
            ScreenState.Ready(today), ui, rememberLazyListState(), {}, { _, _ -> }, RoutineTaps(add = {}),
            onAllRoutines = if (circles) ({}) else null, now = 0L,
        )
    }

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun there(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun bounds(tag: String): Rect = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().first().run { Rect(positionInRoot, Size(size.width.toFloat(), size.height.toFloat())) }
    /** The first routine in a list. */
    private fun habit(): Rect = rule.onAllNodesWithTag("list-habit", useUnmergedTree = true).fetchSemanticsNodes().first().run { Rect(positionInRoot, Size(size.width.toFloat(), size.height.toFloat())) }
    private fun routine(id: String) = ui.rowBounds.getValue(id)

    private fun drag(to: Offset) {
        val plus = bounds("new-task")
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            moveTo(center + (to - plus.center) / 2f)
            moveTo(center + to - plus.center)
        }
        step(400)
    }

    private fun drop() {
        rule.onNodeWithTag("new-task").performTouchInput { up() }
        step()
    }

    private fun letGo(to: Offset): RoutineSpot? {
        drag(to)
        drop()
        assertNull("no task's card", ui.card)
        assertEquals("not a tap", 0, taps)
        return opened.last().spot
    }

    /** What its group on the page says of its category. */
    private fun RoutinesModel.categoryOf(id: String) = when (val h = groups.first { g -> g.routines.any { it.id == id } }.head) {
        is GroupHead.Category -> h.id
        GroupHead.None -> ""
        else -> null
    }

    // @feature:tasks.add-drag-plus
    // @feature:habits.page
    @Test
    fun between_two_routines_of_the_page_it_makes_one_there() {
        routines()
        val m = routine("m")
        drag(Offset(200f, m.top + 3f))
        val outline = bounds("plus-drop")
        assertEquals("their rows part there", m.top, outline.top, 3f)
        assertTrue(there("add-drop-routine"))
        assertFalse("no note, no task", there("add-drop-note") || there("add-drop-task"))
        drop()
        val spot = opened.single().spot
        // (Right below one is as right above the next.)
        assertTrue("$spot", spot in listOf(RoutineSpot.Beside("m", before = true, page.categoryOf("m")), RoutineSpot.Beside("r", before = false, page.categoryOf("r"))))
        assertNull(ui.card)
    }

    // @feature:tasks.add-drag-plus
    // @feature:habits.page
    @Test
    fun below_a_categorys_last_routine_it_makes_one_at_its_end() {
        routines()
        assertEquals(RoutineSpot.Beside("m", before = false, page.categoryOf("m")), letGo(Offset(200f, routine("m").bottom - 2f)))
    }

    /** A folded category, or one without routines, takes it on its heading; made there, it opens. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.categories
    @Test
    fun on_a_folded_category_it_makes_one_in_it_and_the_category_opens() {
        folded = setOf("health")
        routines()
        val heading = bounds("routine-group-head")
        assertEquals(RoutineSpot.In("health"), letGo(heading.center))
        step(400)
        assertEquals("not before it's saved", setOf("health"), folded)
        ui.routineEnded(saved = true)
        step(50)
        assertEquals(emptySet<String>(), folded)
    }

    /** Cards side by side: the ones from there on move over, each in its own row. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.page
    @Test
    fun among_cards_side_by_side_the_place_opens_beside_them() {
        routines(RoutinesView.Month)
        val r = routine("r")
        val m = routine("m")
        assertEquals("side by side", r.top, m.top, 1f)
        drag(Offset(m.center.x, m.center.y))
        val cell = bounds("plus-cell")
        assertEquals("in the second one's place", m.left, cell.left, 2f)
        assertEquals(m.top, cell.top, 2f)
        assertEquals("which moves over", m.width, ui.plusRoom!!.aside(ui, m, m.width), 1f)
        assertEquals("the first stays", 0f, ui.plusRoom!!.aside(ui, r, r.width), 0f)
        drop()
        assertEquals(RoutineSpot.Beside("m", before = true, page.categoryOf("m")), opened.single().spot)
    }

    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun among_todays_circles_it_makes_a_routine_there() {
        todays(circles = true)
        val first = routine(today.routines.first { !it.done }.id)
        assertEquals(RoutineSpot.Beside(today.routines.first { !it.done }.id, before = true, category = ""), letGo(first.center))
    }

    /** After the last one still open, before the ones done today, as the core sorts them. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun after_the_last_open_circle_it_is_the_last_open_one() {
        todays(circles = true)
        val last = today.routines.last { !it.done }
        val at = routine(last.id)
        assertEquals(RoutineSpot.Beside(last.id, before = false, category = ""), letGo(Offset(at.right + at.width / 2f, at.center.y)))
    }

    /** Today's circles a, b and c by the screen's order, those in [done] ticked, in the core's: the done ones last. */
    private fun abc(vararg done: String, ids: List<String> = listOf("a", "b", "c")) {
        val some = today.routines.first()
        val (ticked, open) = ids.map { some.copy(id = it, name = it, done = it in done, fraction = if (it in done) 1.0 else 0.0) }.partition { it.done }
        today = today.copy(routines = open + ticked)
        // (Noticed in this step, drawn from the next on.)
        step()
    }

    /** The circles as they stand, from the left. */
    private fun circles(): List<String> = today.routines.map { it.id }.sortedBy { routine(it).left }

    /** A circle ticked since stays where it is, though the core has it last: the new one still stands where + was let go (g2TSR48S). */
    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun by_a_circle_after_one_just_ticked_the_new_one_stands_there() {
        abc()
        todays(circles = true)
        abc("a")
        step(400)
        assertEquals("the ticked one stays", listOf("a", "b", "c"), circles())
        assertEquals(RoutineSpot.Beside("b", before = true, category = ""), letGo(routine("b").center))
        editor.closed(editor.open.value!!)
        abc("a", ids = listOf("a", "n", "b", "c"))
        step(1_000)
        assertEquals(listOf("a", "n", "b", "c"), circles())
        // The next new one, last, isn't it, though ticking b puts it right before b in the core's.
        abc("b", ids = listOf("a", "n", "b", "c", "x"))
        step(1_000)
        assertEquals(listOf("a", "n", "b", "c", "x"), circles())
    }

    /** Closed unsaved, or opened from elsewhere since: the next new one isn't the one let go there. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun where_plus_was_let_go_is_forgotten_with_its_editor() {
        abc()
        todays(circles = true)
        letGo(routine("b").center)
        assertEquals("b", ui.routineBeside?.routine)
        editor.close()
        assertNull(ui.routineBeside)
        ui.openRoutineEditor(RoutineEditing.New(spot = RoutineSpot.Beside("b", before = true)))
        editor.closed(editor.open.value!!)
        assertEquals("until it's there", "b", ui.routineBeside?.routine)
        // (The hold menu's Routine opens the host itself.)
        editor.open(RoutineEditing.New())
        assertNull(ui.routineBeside)
    }

    /** The other way round: one unticked since stands last, though the core has it first again. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun with_a_circle_just_unticked_the_new_one_stands_where_it_was_let_go() {
        abc("a")
        todays(circles = true)
        abc()
        step(400)
        assertEquals("the unticked one stays", listOf("b", "c", "a"), circles())
        assertEquals(RoutineSpot.Beside("b", before = true, category = ""), letGo(routine("b").center))
        editor.closed(editor.open.value!!)
        abc(ids = listOf("a", "n", "b", "c"))
        step(1_000)
        assertEquals(listOf("n", "b", "c", "a"), circles())
    }

    // @feature:tasks.add-drag-plus
    // @feature:habits.today-strip
    @Test
    fun among_todays_rows_of_routines_it_makes_a_routine_there() {
        todays(circles = false)
        val first = today.routines.first { !it.done }
        val at = routine(first.id)
        assertEquals(RoutineSpot.Beside(first.id, before = true, category = ""), letGo(Offset(200f, at.top + 3f)))
    }

    /** Only routines on Today: far below them it's no place, so letting go is a tap (a task). */
    // @feature:tasks.add-drag-plus
    @Test
    fun far_below_todays_routines_with_no_task_there_it_is_no_routines() {
        today = today.copy(groups = emptyList())
        todays(circles = true)
        drag(Offset(200f, routine(today.routines.first { !it.done }.id).bottom + 200f))
        assertNull(ui.plus.drop)
        drop()
        assertTrue(opened.isEmpty())
        assertEquals(1, taps)
    }

    /** An empty Today takes a task. */
    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_today_takes_a_task() {
        today = today.copy(groups = emptyList(), routines = emptyList())
        todays(circles = true)
        drag(Offset(200f, 400f))
        assertEquals(PlusSpot.End, ui.plus.drop?.spot)
        drop()
        assertTrue(ui.card != null)
        assertTrue(opened.isEmpty())
    }

    /** So do a tag without tasks and an empty Upcoming. */
    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_tag_takes_a_task() = emptyTakes(Route.Tag("work")) {
        ViewPageContent(ScreenState.Ready(sampleTagView.copy(parts = emptyList())), tagHead("work"), tagEmpty(), "route-tag", ui, rememberLazyListState(), {}, { _, _ -> })
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_upcoming_takes_a_task() = emptyTakes(Route.Upcoming) {
        UpcomingContent(ScreenState.Ready(sampleUpcoming.copy(parts = emptyList())), ui, rememberLazyListState(), {}, { _, _ -> }, now = 0L)
    }

    private fun emptyTakes(route: Route, content: @Composable () -> Unit) {
        onPage(route, content)
        drag(Offset(200f, 400f))
        assertEquals(PlusSpot.End, ui.plus.drop?.spot)
        drop()
        assertTrue(ui.card != null)
    }

    /** Among the ones others shared there's no place for a new one, which is shared with nobody yet. */
    // @feature:tasks.add-drag-plus
    // @feature:habits.page
    @Test
    fun among_the_shared_ones_it_makes_none() {
        routines()
        page = page.copy(groups = page.groups.map { if (it.head is GroupHead.Category) it.copy(head = GroupHead.Shared) else it })
        step(100)
        val shared = page.groups.first { it.head == GroupHead.Shared }.routines.map { it.id }
        val spot = letGo(routine(shared.last()).center) as RoutineSpot.Beside
        assertFalse("$spot", spot.routine in shared)
    }

    /** TalkBack, which can't drag, has it as an action. */
    // @feature:tasks.add-drag-plus
    @Test
    fun talkback_adds_one_below_a_routine() {
        todays(circles = true)
        val first = today.routines.first { !it.done }
        val actions = rule.onAllNodesWithTag("routine-circle").fetchSemanticsNodes().first().config[SemanticsActions.CustomActions]
        assertTrue(actions.single { it.label == "Add a routine below" }.action())
        assertEquals(RoutineSpot.Beside(first.id, before = false, category = ""), opened.single().spot)
    }

    /** Below the routines it's a task's again. */
    // @feature:tasks.add-drag-plus
    @Test
    fun by_a_task_of_today_it_still_adds_a_task() {
        todays(circles = true)
        val id = today.groups.first { it.rows.isNotEmpty() }.rows.last().id
        drag(Offset(200f, bounds("task-$id").center.y + 4f))
        drop()
        assertTrue("${ui.card?.beside}", ui.card?.beside != null)
        assertTrue(opened.isEmpty())
    }

    /** The + turns into the new routine's row in the gap, and back when the editor closes without one. */
    // @feature:tasks.add-drag-plus
    @Test
    fun closed_without_a_routine_it_goes_back_into_the_plus() {
        routines()
        letGo(Offset(200f, routine("m").bottom - 2f))
        val m = routine("m")
        val place = ui.place!!
        step(400)
        val row = bounds("plus-place")
        assertEquals("in the gap", m.bottom, row.top, 6f)
        assertTrue("a row: $row", row.width > 300f)
        assertEquals("the gap stays open", 1f, ui.plusRoom!!.shareAt(place), 0f)
        assertTrue("the + is there", ui.plusAway)
        ui.routineEnded(saved = false)
        step(400)
        step(400)
        assertNull(ui.place)
        assertFalse(there("plus-place"))
        assertFalse("the gap is closed", ui.plusRoom!!.open)
        assertFalse("the + is in its corner", ui.plusAway)
    }

    /** A routine never goes right in an area: + let go among the ones there is a task's. */
    // @feature:tasks.add-drag-plus @feature:areas.page
    @Test
    fun an_areas_routines_take_none() {
        onPage(Route.Area("work")) { AreaListContent(sampleAreaList.copy(routines = sampleListRoutines), ui, rememberLazyListState()) }
        val r = habit()
        drag(Offset(200f, r.center.y))
        assertFalse("${ui.plus.drop?.spot}", ui.plus.drop?.spot is PlusSpot.Routine)
        drop()
        assertTrue(opened.isEmpty())
    }

    /** Saved, its own row takes over in the gap, without a jump. */
    // @feature:tasks.add-drag-plus
    @Test
    fun saved_its_own_row_takes_the_place() {
        routines()
        letGo(Offset(200f, routine("m").bottom - 2f))
        step(400)
        val row = bounds("plus-place")
        val health = page.groups.first { it.head is GroupHead.Category }
        page = page.copy(groups = page.groups.map { g -> if (g === health) g.copy(routines = g.routines + g.routines.last().copy(id = "new", name = "Stretch")) else g })
        step()
        ui.routineEnded(saved = true)
        step(48)
        assertEquals("new", ui.landing?.id())
        assertEquals(row.top, routine("new").top, 8f)
        repeat(100) { step() }
        assertNull(ui.landing)
        assertFalse(there("plus-place"))
        assertFalse(ui.plusRoom!!.open)
        assertFalse(ui.plusAway)
    }
}
