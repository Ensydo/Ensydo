package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.time.LocalDate

/**
 * A routine dragged onto a category on the Routines page (`HabitsPage.svelte`'s drag, grouped by
 * category), TalkBack's Move to category…, and the table's days that still move sideways.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class RoutineDragComposeTest : NotesComposeTest() {
    /**
     * [sampleRoutines] in [view] with where each can go, as the core says: Snacks and Water (no
     * category) into Health or Home, Read and Morning run (Health) into Home or out of it; Home is
     * empty. [none]: with no routine left without a category (Snacks and Water in Health).
     */
    private fun model(view: RoutinesView = RoutinesView.Table, none: Boolean = true): RoutinesModel {
        val base = if (view == RoutinesView.Table) sampleRoutines else sampleRoutines(view)
        val (loose, health) = base.groups
        val home = RoutineGroup("home", GroupHead.Category("Home", null, "home", up = true, down = false), emptyList())
        val out = loose.routines.map { it.copy(drops = listOf("health", "home")) }
        val inHealth = health.routines.map { it.copy(drops = listOf("home", "")) }
        val groups = if (none) {
            listOf(loose.copy(routines = out), health.copy(routines = inHealth), home)
        } else {
            listOf(loose.copy(routines = emptyList()), health.copy(routines = inHealth + out.map { it.copy(drops = listOf("home", "")) }), home)
        }
        return base.copy(groups = groups)
    }

    private val store = HeldStore()
    private val filed = mutableListOf<Pair<String, String?>>()
    private val opened = mutableListOf<String>()
    private val sheets = mutableListOf<String>()
    private val held = mutableListOf<String>()

    private fun show(m: RoutinesModel) = show { m }

    private fun show(m: () -> RoutinesModel) = rule.setContent {
        EnsydoTheme { CompositionLocalProvider(LocalWritten provides store::written) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RoutinesContent(
                    ScreenState.Ready(m()),
                    remember { Chrome() },
                    rememberLazyListState(),
                    onHold = { held += it },
                    categories = remember { CategoryMenus {} },
                    onFile = { id, cat -> filed += id to cat },
                    onFileSheet = { sheets += it },
                    onOpen = { opened += it },
                )
            }
        } }
    }

    /** Routine [name]'s node tagged [tag] (its row's name, a line or a card), on screen. */
    private fun routine(tag: String, name: String) = rule.onNode(hasTestTag(tag) and inSight and (hasText(name) or hasAnyDescendant(hasText(name))) and !hasAnyAncestor(hasTestTag("routine-lifted")))

    /** Category [name]'s heading on screen, and where it is. */
    private fun heading(name: String) = rule.onNode(hasTestTag("routine-group") and inSight and hasAnyDescendant(hasText(name)))

    private fun SemanticsNodeInteraction.bounds(): Rect = fetchSemanticsNode().boundsInRoot

    /** Holds [node] at its middle until it lifts, then moves the finger to [to] (in the root) in a few steps. */
    private fun SemanticsNodeInteraction.holdAndMove(to: Offset?, from: Offset? = null) = performTouchInput {
        val start = from ?: center
        down(start)
        advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
        // (an event after the timeout, short of the touch slop: the hold is noticed)
        moveBy(Offset(0f, 1f))
        if (to != null) {
            val at = this@holdAndMove.bounds().topLeft
            val by = to - (at + start)
            repeat(4) { moveBy(by / 4f) }
        }
    }

    private fun SemanticsNodeInteraction.letGo() = performTouchInput { up() }

    // @feature:habits.categories
    @Test
    fun aRowHeldAndDraggedOntoACategorysHeadingIsFiledThere() {
        show(model())
        val target = heading("Health").bounds().center
        val snacks = routine("routine-name", "Snacks")
        snacks.holdAndMove(target)
        rule.waitForIdle()
        // A copy follows the finger, and the heading it would go to lights.
        rule.onNodeWithTag("routine-lifted").assertExists()
        heading("Health").assertIsSelected()
        snacks.letGo()
        rule.waitForIdle()
        assertEquals(listOf("s" to "health"), filed)
        // (No new groups come here: a moment after the store answered, the copy goes.)
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        // The hold opened nothing.
        assertEquals(emptyList<String>(), opened)
    }

    /** The system takes the touch (a call, the screen locked) while a routine is held over a category: no one dropped it. */
    // @feature:habits.categories
    @Test
    fun aCancelledDragFilesNothing() {
        show(model())
        val target = heading("Health").bounds().center
        val snacks = routine("routine-name", "Snacks")
        snacks.holdAndMove(target)
        rule.waitForIdle()
        heading("Health").assertIsSelected()
        snacks.performTouchInput { cancel() }
        rule.waitForIdle()
        assertEquals(emptyList<Pair<String, String?>>(), filed)
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        assertEquals(emptyList<String>(), opened)
        // And it can be dragged again.
        snacks.holdAndMove(target)
        snacks.letGo()
        rule.waitForIdle()
        assertEquals(listOf("s" to "health"), filed)
    }

    /** A store that takes 3 seconds to write it: the routine stays where it was let go until the page has it there (8nq2R9Xq). */
    // @feature:habits.categories
    @Test
    @Config(qualifiers = "w412dp-h500dp-xxhdpi")
    fun aFiledRoutineStaysUntilASlowStoreHasIt() {
        store.hold()
        // Long enough that the heading scrolls away.
        fun long(m: RoutinesModel) = m.copy(
            groups = m.groups.map { g -> if (g.key == "home") g.copy(routines = (1..12).map { m.groups[1].routines[0].copy(id = "x$it", name = "More $it") }) else g },
        )
        var shown by mutableStateOf(long(model()))
        show { shown }
        val target = heading("Health").bounds().center
        val snacks = routine("routine-name", "Snacks")
        snacks.holdAndMove(target)
        snacks.letGo()
        rule.waitForIdle()
        assertEquals(listOf("s" to "health"), filed)
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertExists()
        // It lies on the page, and scrolls with it.
        fun copy() = rule.onNodeWithTag("routine-lifted").fetchSemanticsNode().positionInRoot.y
        fun health() = heading("Health").fetchSemanticsNode().positionInRoot.y
        val (copyWas, healthWas) = copy() to health()
        rule.onAllNodes(hasScrollToIndexAction() and hasAnyDescendant(hasTestTag("routine-group"))).onFirst().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 50f) }
        rule.waitForIdle()
        assertTrue("the page scrolled", health() < healthWas - 30)
        assertEquals(healthWas - health(), copyWas - copy(), 1.5f)
        // Its place scrolled out of sight, nothing of it is left over the page to take a touch.
        fun scroll(by: Float) {
            rule.onAllNodes(hasScrollToIndexAction() and hasAnyDescendant(hasTestTag("routine-name"))).onFirst().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            rule.waitForIdle()
        }
        scroll(5_000f)
        assertTrue("the heading is out of sight", rule.onAllNodes(hasTestTag("routine-group") and hasAnyDescendant(hasText("Health"))).fetchSemanticsNodes().none { it.boundsInRoot.height > 0f })
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        scroll(-5_000f)
        rule.onNodeWithTag("routine-lifted").assertExists()
        store.answer()
        shown = long(model(none = false))
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        assertTrue(routine("routine-name", "Snacks").bounds().top > heading("Health").bounds().top)
    }

    /** An earlier change's groups come while the drop is still being written: it stays where it was let go, not back in its old place (AGvzrtMO). */
    // @feature:habits.categories
    @Test
    fun aFiledRoutineStaysWhileAnEarlierChangesGroupsCome() {
        store.hold()
        var shown by mutableStateOf(model())
        show { shown }
        val target = heading("Health").bounds().center
        val snacks = routine("routine-name", "Snacks")
        snacks.holdAndMove(target)
        snacks.letGo()
        rule.waitForIdle()
        assertEquals(listOf("s" to "health"), filed)
        // Another routine got a new name before the drop.
        shown = model().let { m -> m.copy(groups = m.groups.map { g -> g.copy(routines = g.routines.map { if (it.id == "r") it.copy(name = "Read more") else it }) }) }
        rule.waitForIdle()
        routine("routine-name", "Read more").assertExists()
        rule.onNodeWithTag("routine-lifted").assertExists()
        store.answer()
        shown = model(none = false)
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
    }

    // @feature:habits.categories
    @Test
    fun droppedOnTheRoutinesWithoutACategoryItGoesOutOfItsOwn() {
        show(model())
        val water = routine("routine-name", "Water the plants").bounds().center
        val read = routine("routine-name", "Read")
        read.holdAndMove(water)
        read.letGo()
        rule.waitForIdle()
        assertEquals(listOf("r" to null), filed)
    }

    // @feature:habits.categories
    @Test
    fun heldAndLetGoStillOrOverItsOwnCategoryNothingIsFiled() {
        show(model())
        val snacks = routine("routine-name", "Snacks")
        snacks.holdAndMove(null)
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertExists()
        snacks.letGo()
        rule.waitForIdle()
        // Over its own category's heading: not a place it can go, nothing lights.
        val own = heading("Health").bounds().center
        val read = routine("routine-name", "Read")
        read.holdAndMove(own)
        rule.waitForIdle()
        assertFalse(heading("Health").fetchSemanticsNode().config.getOrElse(SemanticsProperties.Selected) { false })
        read.letGo()
        rule.waitForIdle()
        assertEquals(emptyList<Pair<String, String?>>(), filed)
        assertEquals(emptyList<String>(), opened)
    }

    // @feature:habits.categories
    @Test
    fun heldWithNoMoveAndLetGoItOpensNothing() {
        show(model())
        val snacks = routine("routine-name", "Snacks")
        // A hold that lifts it, the finger quite still (no move at all), then let go where it is.
        snacks.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(android.view.ViewConfiguration.getLongPressTimeout() + 100L)
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertExists()
        snacks.performTouchInput {
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            up()
        }
        rule.waitForIdle()
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        assertEquals(emptyList<String>(), opened)
        assertEquals(emptyList<Pair<String, String?>>(), filed)
    }

    /** Shared with me shows only with a routine under it (XpzqG1dE): one filed elsewhere still goes back there. */
    // @feature:habits.categories
    @Test
    fun aSharedRoutineInACategoryFindsSharedWithMeWhileItIsHeld() {
        val m = model()
        show(m.copy(groups = m.groups.map { g -> g.copy(routines = g.routines.map { if (it.name == "Read") it.copy(drops = listOf("home", "shared")) else it }) }))
        val shared = { rule.onAllNodesWithText("Shared with me").fetchSemanticsNodes() }
        assertEquals(0, shared().size)
        val read = routine("routine-name", "Read")
        val start = read.bounds().center
        read.holdAndMove(null)
        rule.waitForIdle()
        val to = shared().single().boundsInRoot.center
        read.performTouchInput { repeat(4) { moveBy((to - start) / 4f) } }
        rule.waitForIdle()
        assertTrue(heading("Shared with me").fetchSemanticsNode().config.getOrElse(SemanticsProperties.Selected) { false })
        read.letGo()
        rule.waitForIdle()
        assertEquals(listOf("r" to null), filed)
    }

    // @feature:habits.categories
    @Test
    fun withNoRoutineLeftWithoutACategoryNoCategoryShowsAboveTheFirstWhileOneIsHeld() {
        show(model(none = false))
        rule.onNodeWithTag("habit-drop-no-category").assertDoesNotExist()
        val headingWas = heading("Health").bounds()
        val read = routine("routine-name", "Read")
        read.holdAndMove(null)
        rule.waitForIdle()
        // In the room above the heading: nothing moves as it shows.
        val pill = rule.onNodeWithTag("habit-drop-no-category").assertTextEquals("No category").bounds()
        assertTrue("$pill above $headingWas", pill.bottom <= heading("Health").bounds().top + 1f)
        assertEquals(headingWas.bottom, heading("Health").bounds().bottom, 1f)
        read.performTouchInput {
            val by = pill.center - (this@RoutineDragComposeTest.routine("routine-name", "Read").bounds().topLeft + center)
            repeat(4) { moveBy(by / 4f) }
        }
        rule.waitForIdle()
        read.letGo()
        rule.waitForIdle()
        assertEquals(listOf("r" to null), filed)
        rule.onNodeWithTag("habit-drop-no-category").assertDoesNotExist()
    }

    // @feature:habits.categories
    @Test
    fun aCardHeldOnItsCheckOpensItsAddSheetAndHeldElsewhereIsDragged() {
        show(model(RoutinesView.Week))
        rule.onNode(hasTestTag("routine-check") and inSight and hasAnyAncestor(hasTestTag("routine-card") and hasAnyDescendant(hasText("Snacks"))), useUnmergedTree = true)
            .performTouchInput { longClick() }
        rule.waitForIdle()
        assertEquals(listOf("s"), held)
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        // (Health, mid-page: Home is near the bottom, where the page scrolls under the finger)
        val health = heading("Health").bounds().center
        val card = routine("routine-card", "Snacks")
        card.holdAndMove(health)
        card.letGo()
        rule.waitForIdle()
        assertEquals(listOf("s" to "health"), filed)
    }

    // @feature:habits.categories
    @Test
    fun aCompactLineIsDraggedToo() {
        show(model(RoutinesView.Compact))
        val home = heading("Home").bounds().center
        val line = routine("routine-line", "Morning run")
        // Held on its name: its check's hold is its Add sheet.
        line.holdAndMove(home, from = null)
        line.letGo()
        rule.waitForIdle()
        assertEquals(listOf("m" to "home"), filed)
    }

    // A sideways swipe on a row's days still moves them (bv8xor1a), with the drag on the row.
    // @feature:habits.categories @feature:habits.table-swipe-days
    @Test
    fun aSwipeOnTheDaysStillMovesThemAndDragsNothing() {
        val today = LocalDate.parse("2026-12-16")
        val dates = (29 downTo 0).map { today.minusDays(it.toLong()) }
        val m = model().let { m ->
            m.copy(
                groups = m.groups.map { g -> g.copy(routines = g.routines.map { r -> r.copy(recent = dates.map { RoutineDay(it.toString(), if (it == today) "open" else "done") }) }) },
                daysChoice = RoutinesDays.Thirty,
                days = dates.map { DayHead(it.toString(), it.dayOfWeek.value % 7, it.dayOfMonth, it == today) },
            )
        }
        show(m)
        await { count("routine-days-window") > 0 }
        val day = SemanticsMatcher.expectValue(DayDate, today.minusDays(5).toString())
        val before = rule.onAllNodes(day).fetchSemanticsNodes().first().positionInRoot.x
        val column = with(rule.density) { COLUMN.toPx() }
        rule.onAllNodes(hasTestTag("routine-days-window") and inSight)[0].performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(column * 0.4f, 2f)) }
            up()
        }
        rule.waitForIdle()
        val after = rule.onAllNodes(day).fetchSemanticsNodes().first().positionInRoot.x
        assertTrue("moved right: $before → $after", after > before)
        rule.onNodeWithTag("routine-lifted").assertDoesNotExist()
        assertEquals(emptyList<Pair<String, String?>>(), filed)
    }

    // @feature:habits.categories
    @Test
    fun talkBackHasMoveToCategoryWhereARoutineCanBeFiled() {
        show(model())
        val actions = routine("routine-name", "Snacks").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        val move = actions.single { it.label == "Move to category…" }
        rule.runOnUiThread { move.action() }
        assertEquals(listOf("s"), sheets)
    }

    // @feature:habits.categories
    @Test
    fun withNowhereToGoThereIsNoMoveToCategory() {
        // Grouped by list (no drops): none.
        rule.setContent { EnsydoTheme { RoutineLine(sampleRoutines.groups[0].routines[0], LocalColors.current, onFile = { sheets += it }) {} } }
        val none = rule.onNode(hasTestTag("routine-line") and inSight).fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertTrue(none.none { it.label == "Move to category…" })
    }

    @Test
    fun groupAtReadsTheHeadingsAndRowsUnderTheFinger() {
        val items = listOf(
            LaidOut("header", 0, 100),
            LaidOut("/s", 100, 140),
            LaidOut("group:health", 140, 200),
            LaidOut("health/r", 200, 240),
            LaidOut("add-category", 240, 280),
        )
        assertEquals("", groupAt(items, 120, null, 0))
        assertEquals("health", groupAt(items, 150, null, 0))
        assertEquals("", groupAt(items, 150, "health", 30))
        assertEquals("health", groupAt(items, 175, "health", 30))
        assertEquals("health", groupAt(items, 220, null, 0))
        assertNull(groupAt(items, 50, null, 0))
        assertNull(groupAt(items, 250, null, 0))
        assertNull(groupAt(items, 400, null, 0))
    }
}

/**
 * The Routines screen over a core that answers with a page of one routine, its details and the
 * Layers sample: a phone has Layers in a sheet, a wide window beside the page, and Move to
 * category… opens the file sheet.
 */
class RoutinesPanelComposeTest : NotesComposeTest() {
    private class Core : ScreenSource {
        val sent = mutableListOf<JSONObject>()
        val keys = mutableListOf<String>()
        private val people = JSONObject(RoutinesPanelComposeTest::class.java.getResource("/routine-people.json")!!.readText()).getJSONObject("together")
        private val layers = JSONObject(RoutinesPanelComposeTest::class.java.getResource("/routine-layers.json")!!.readText())
        val id: String = people.getJSONObject("card").getString("id")

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            synchronized(keys) { keys += key }
            val k = JSONObject(key)
            return when (k.optString("screen")) {
                "routines" -> JSONObject()
                    .put("screen", "routines")
                    .put("any", true)
                    .put("view", "compact")
                    .put(
                        "groups",
                        JSONArray()
                            .put(JSONObject().put("key", "").put("kind", JSONObject().put("type", "none")).put("routines", JSONArray().put(JSONObject(people.getJSONObject("card").toString()).put("drops", JSONArray().put("health")))))
                            .put(JSONObject().put("key", "health").put("kind", JSONObject().put("type", "category").put("id", "health").put("name", "Health")).put("routines", JSONArray())),
                    )
                    .put("layers", layers)
                    .toString()
                "routine" -> JSONObject(people.toString())
                    .put("screen", "routine")
                    .put("fileIn", JSONArray().put(JSONObject().put("id", "health").put("name", "Health")))
                    .toString()
                else -> null
            }
        }

        override fun send(event: () -> JSONObject) {
            synchronized(sent) { sent += event() }
        }
    }

    private fun show(core: Core, ui: Chrome = Chrome()) = rule.setContent {
        EnsydoTheme {
            RoutinesScreen(remember { RoutinesViewModel(core) }, remember { RoutineLayerViewModel(core) }, ui)
        }
    }

    // @feature:habits.page
    // The views under the header, as Upcoming's, and the bar's Routines tapped again goes to the next (6zRmgfRH).
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theBarsRoutinesTappedAgainShowsTheNextViewAndTheSwitchPicksOne() {
        val core = Core()
        val ui = Chrome()
        show(core, ui)
        await { count("habits-views") > 0 }
        rule.onNodeWithTag("habits-view-table").assertIsSelected()
        rule.runOnUiThread { ui.placeAgain!!.tap() }
        rule.waitForIdle()
        rule.onNodeWithTag("habits-view-compact").assertIsSelected()
        rule.runOnUiThread { ui.placeAgain!!.tap() }
        rule.waitForIdle()
        // Round again from the last: the first.
        rule.onNodeWithTag("habits-view-week").assertIsSelected()
        rule.onNodeWithTag("habits-view-year").performClick()
        rule.onNodeWithTag("habits-view-year").assertIsSelected()
        await { synchronized(core.keys) { core.keys.any { "year" in it } } }
    }

    // @feature:habits.sidebar
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aPhoneHasLayersInASheet() {
        show(Core())
        await { count("view-subtitle") > 0 }
        assertEquals(0, count("habits-layers-panel"))
        rule.onNode(hasTestTag("view-subtitle") and inSight).performClick()
        await { count("habits-layers-sheet") > 0 }
    }

    // @feature:habits.sidebar
    @Test
    @Config(qualifiers = "w900dp-h700dp-xhdpi")
    fun aWideWindowHasLayersBesideThePage() {
        val core = Core()
        show(core)
        await { count("habits-layers-panel") > 0 }
        await { count("routine-layers-today") > 0 }
        // What the page is, not a way to a sheet that would say the same as the panel.
        assertTrue(SemanticsActions.OnClick !in rule.onNodeWithTag("view-subtitle").fetchSemanticsNode().config)
        // Beside the page, at its start.
        val panel = rule.onNodeWithTag("habits-layers-panel").fetchSemanticsNode().boundsInRoot
        val line = rule.onNode(hasTestTag("routine-line") and inSight).fetchSemanticsNode().boundsInRoot
        assertTrue("$panel beside $line", panel.right <= line.left + 1f && panel.left == 0f)
        // A tap on its rows is the sheet's: Relevant today asks the core for that page.
        rule.onNode(hasTestTag("routine-layers-today-switch") and inSight).performClick()
        await { synchronized(core.keys) { core.keys.any { "todayOnly" in it } } }
    }

    // @feature:habits.categories
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun moveToCategoryOpensTheFileSheetWithNoCategoryForTheUsersOwn() {
        val core = Core()
        show(core)
        await { count("routine-line") > 0 }
        val line = rule.onNode(hasTestTag("routine-line") and inSight).fetchSemanticsNode()
        val move = line.config.getOrNull(SemanticsActions.CustomActions).orEmpty().single { it.label == "Move to category…" }
        rule.runOnUiThread { move.action() }
        await { count("routine-file-health") > 0 }
        rule.onNode(hasTestTag("routine-file-none") and inSight).assertExists()
        rule.onNode(hasText("No category") and inSight).assertExists()
        rule.onNode(hasTestTag("routine-file-health") and inSight).performClick()
        await { synchronized(core.sent) { core.sent.any { it.optString("event") == "file" } } }
        val e = synchronized(core.sent) { core.sent.first { it.optString("event") == "file" } }
        assertEquals(core.id, e.getString("id"))
        assertEquals("health", e.getString("category"))
        await { count("routine-file") == 0 }
    }
}
