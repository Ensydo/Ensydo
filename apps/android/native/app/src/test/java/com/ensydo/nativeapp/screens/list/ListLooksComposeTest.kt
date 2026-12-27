package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.LocalPullSearch
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.AreaTone
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.Edge
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MARK
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The list pages' looks behind the switches (P8CiNqqg): a list as groups, and the header that scrolls away. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class ListLooksComposeTest : NotesComposeTest() {
    private val drops = mutableListOf<Pair<String, DropSlot>>()
    private val checked = mutableListOf<String>()
    private var folded by mutableStateOf(emptySet<String>())
    private var dev by mutableStateOf(DevState())
    private val ui = Chrome()
    private lateinit var state: LazyListState
    private lateinit var view: android.view.View
    private var page = Color.Unspecified
    private var searches = 0
    private var first = 0
    private var area by mutableStateOf(false)

    private var model by mutableStateOf(sampleList)
    private val opened = mutableListOf<String>()

    private fun show(vararg on: String) {
        dev = DevState(on = on.toSet())
        rule.setContent {
            view = LocalView.current
            PhoneTouch { CompositionLocalProvider(LocalDev provides dev, LocalPageSearch provides { searches++ }, LocalPullSearch provides { }) { EnsydoTheme {
                val c = LocalColors.current
                page = c.background
                state = rememberLazyListState(first)
                CompositionLocalProvider(LocalSynced provides SettingsModel(swipes = mapOf("task" to RowSwipe("complete", "select")))) {
                    Box(Modifier.fillMaxSize().background(c.background).testTag("screen")) {
                        ListContent(
                            ScreenState.Ready(model), folded, ui, PageHead(model.name, LucidePaths.List, c.violet500, area = if (area) AreaTone("violet") else null), "route-list", state,
                            { opened += it.id }, { t, _ -> checked += t.id }, {}, {}, {}, {}, {},
                            onDrop = { id, slot -> drops += id to slot },
                        )
                    }
                }
            } } }
        }
        rule.waitForIdle()
    }

    private fun top(tag: String): Dp = rule.onNode(hasTestTag(tag) and inSight).getUnclippedBoundsInRoot().top

    /** The screen's colour at [x], [y]. */
    private fun at(x: Dp, y: Dp): Color = with(rule.density) {
        val shot = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        rule.runOnIdle { view.draw(Canvas(shot)) }
        Color(shot.getPixel(x.roundToPx(), y.roundToPx()))
    }

    private fun statusBar(px: Int) {
        rule.runOnIdle {
            val bars = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, px, 0, 0)).build()
            ViewCompat.dispatchApplyWindowInsets(view, bars)
        }
        rule.waitForIdle()
    }

    private fun hold(tag: String, by: Float) = rule.onNodeWithTag(tag).performTouchInput {
        down(Offset(200f, 20f))
        advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
        repeat(4) { moveBy(Offset(0f, by / 4)) }
    }

    // @feature:sections.manage
    @Test
    fun aGroupIsRoundAtItsEndsAndSquareBetweenItsRows() {
        show("list-groups=A")
        // Just inside the row's top-left corner (12 dp from the side): cut by a large corner, filled at a small one.
        assertEquals("the first row", page, at(14.dp, top("task-a1") + 1.dp))
        assertNotEquals("the row between", page, at(14.dp, top("task-a2") + 2.dp))
    }

    private fun dragsIntoAnotherGroup(look: String) {
        show("list-groups=$look")
        hold("task-n1", 130f)
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("n1"), drops.map { it.first })
        assertTrue(drops[0].second.part, drops[0].second.part.startsWith("sec:"))
    }

    // @feature:tasks.move
    @Test
    fun aRowDragsIntoAnotherGroup() = dragsIntoAnotherGroup("A")

    // @feature:tasks.move
    @Test
    fun aRowDragsIntoAnotherGroupUnderItsCap() = dragsIntoAnotherGroup("B")

    // @feature:tasks.move
    @Test
    fun aRowDragsOntoAnotherSurface() = dragsIntoAnotherGroup("C")

    // @feature:tasks.move
    @Test
    fun theRowsBesideTheGapOpenToIt() {
        val at = DropSlot("sec:s1", before = "a3", y = 0)
        val places = liftPlaces(sampleList, emptySet(), "sec:s1/a1", at, headed = true)
        assertEquals(GroupPlace(Edge.Inner, Edge.Open), places["sec:s1/a2"]?.copy(line = false))
        assertEquals(GroupPlace(Edge.Open, Edge.Outer), places["sec:s1/a3"])
        // The part it came from closes; without a heading its first row stays the group's top.
        val left = liftPlaces(sampleList, emptySet(), "none/n1", DropSlot("sec:s1", before = "a1", y = 0), headed = true)
        assertEquals(Edge.Open, left["head:sec:s1"]?.bottom)
        assertEquals(null, left["head:none"])
    }

    // @feature:tasks.swipe-actions
    @Test
    fun aRowInAGroupSwipesToDone() {
        show("list-groups=B")
        rule.onNodeWithTag("task-a1").performTouchInput {
            down(Offset(60f, 20f))
            repeat(5) { moveBy(Offset(40f, 0f)) }
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("a1"), checked)
    }

    // @feature:sections.manage
    @Test
    fun aFoldedGroupIsItsHeadingAlone() {
        show("list-groups=B")
        val y = top("section-sec:s1") + 1.dp
        val later = top("section-sec:s2")
        rule.runOnIdle { folded = setOf("s1") }
        rule.waitForIdle()
        rule.onNodeWithTag("task-a1").assertDoesNotExist()
        assertTrue("the next group moved up", top("section-sec:s2") < later - 100.dp)
        // All its corners are large now, the lower ones too.
        assertEquals(page, at(14.dp, y))
        assertEquals(page, at(14.dp, y + 41.dp))
    }

    /** The name's line fits its heading at 100 % and at a phone's largest text. */
    private fun nameFits(look: String) {
        show("list-groups=$look")
        val row = rule.onNodeWithTag("section-sec:s1").getUnclippedBoundsInRoot()
        val name = rule.onAllNodesWithTag("heading-name", useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.boundsInRoot }.first { it.top >= row.top.value && it.bottom <= row.bottom.value + 40f }
        assertTrue("$name in $row", name.top >= row.top.value && name.bottom <= row.bottom.value)
    }

    // @feature:sections.manage
    @Test
    fun aGroupsNameFitsItsHeading() = nameFits("A")

    // @feature:sections.manage
    @Test
    @Config(fontScale = 2f)
    fun aGroupsNameFitsItsHeadingInLargeText() = nameFits("A")

    // @feature:sections.manage
    @Test
    @Config(fontScale = 2f)
    fun aNameOnItsGroupFitsInLargeText() = nameFits("B")

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theFlatHeaderScrollsAwayAndNoPillTakesItsPlace() {
        show("list-header=A")
        statusBar(24)
        for (look in listOf("A", "B", "C")) {
            rule.runOnIdle { dev = DevState(on = setOf("list-header=$look")) }
            rule.waitForIdle()
            assertEquals(1, count("list-title"))
            assertEquals(0, count("pill-title"))
            assertTrue("clear of the status bar", top("more") >= 24.dp)
            rule.onNodeWithTag("view-options").performClick()
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            // Search too when every page's header has it (the bar's trial).
            rule.onNodeWithTag("page-search").performClick()
            rule.runOnIdle { assertEquals(1, searches); searches = 0 }
            rule.onNodeWithTag("more").performClick()
            rule.runOnIdle { assertNotEquals(null, ui.headerMenu); ui.headerMenu = null }
            assertEquals("the filters are in it", 1, count("filter-completed"))
            assertTrue("on its colour", at(4.dp + if (look == "A") 0.dp else 20.dp, top("filter-bar") + 20.dp) != page)
            scroll(400f)
            assertEquals(0, count("pill-title"))
            assertRowsBehindTheClock()
            scroll(-400f)
        }
    }

    private fun scroll(dp: Float) {
        rule.runOnIdle { state.dispatchRawDelta(dp * rule.density.density) }
        rule.waitForIdle()
    }

    /** Where the list's first item under its header starts. */
    private fun contentTop(): Dp = with(rule.density) { state.layoutInfo.visibleItemsInfo.first { it.index == 1 }.offset.toDp() }

    /** Nothing of its own is behind the status bar: a row scrolled there shows. */
    private fun assertRowsBehindTheClock() {
        fun inked() = (30..380 step 1).any { x -> (4..20 step 2).any { y -> at.getPixel(x, y) != page.toArgb() } }
        // (Somewhere in two rows' height there's a title, not the room between them.)
        val seen = (0 until 11).any { scroll(8f); shoot(); inked() }
        assertTrue("rows show behind the clock", seen)
        scroll(-88f)
    }

    private lateinit var at: Bitmap

    private fun shoot() {
        at = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        rule.runOnIdle { view.draw(Canvas(at)) }
    }

    private fun box(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    /** The owner's header (o3HRW6TE) becomes the island, whose section row still opens the sections. */
    // @feature:views.options
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theDarkerHeaderTurnsIntoTheIsland() {
        show("list-header=D")
        statusBar(24)
        for (name in listOf("Work", "Everything for the new flat before we move")) {
            rule.runOnIdle { model = sampleList.copy(name = name) }
            rule.waitForIdle()
            assertNotEquals("darker than the page, behind the clock too", page, at(6.dp, 6.dp))
            assertEquals("the page's round corner is cut into it", page, at(206.dp, contentTop() - 8.dp))
            assertNotEquals("at its round corner", page, at(2.dp, contentTop() - 8.dp))
            assertTrue("the filters are in it", box("filter-bar").bottom <= contentTop().value)
            press("filter-completed")
            press("view-options")
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            scroll(300f)
            val title = box("list-title")
            assertTrue("in the island's row: $title", title.top >= 30f && title.top + 26f <= 24f + 6f + 53f)
            assertTrue("clear of its buttons", title.right <= box("page-search").left)
            rule.onNodeWithTag("filter-bar", useUnmergedTree = true).assertIsNotDisplayed()
            assertRowsBehindTheClock()
            press("view-options")
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            scroll(60f)
            press("island-section")
            rule.onNodeWithTag("jump-section-sec:s1").performClick()
            rule.waitForIdle()
            assertEquals("the menu closed", 0, count("island-section-menu"))
            scroll(-3000f)
            rule.onNodeWithTag("filter-bar", useUnmergedTree = true).assertIsDisplayed()
        }
    }

    private fun press(tag: String) {
        rule.onNodeWithTag(tag, useUnmergedTree = true).performClick()
        rule.waitForIdle()
    }

    /** It goes as far as the list has been scrolled, both ways, and stops there: nothing runs on its own. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theHeaderFollowsTheScroll() {
        show("list-header=D")
        statusBar(24)
        val steps = listOf(0f, 20f, 40f, 60f, 80f)
        fun places() = listOf(box("list-title").width, box("more").right)
        val down = steps.mapIndexed { i, y -> if (i > 0) scroll(y - steps[i - 1]); places() }
        for ((a, b) in down.zipWithNext()) assertTrue("smaller and further in: $a, $b", b[0] < a[0] && b[1] < a[1])
        rule.mainClock.advanceTimeBy(2000)
        assertEquals("it stops where the scroll does", down.last(), places())
        for (i in steps.indices.reversed()) {
            assertEquals("the same way back", down[i], places())
            if (i > 0) scroll(steps[i - 1] - steps[i])
        }
    }

    /** A finger on the header scrolls the list, and one on a chip of it too. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theHeaderScrollsTheList() {
        show("list-header=D")
        statusBar(24)
        for (tag in listOf("list-title", "filter-completed")) {
            rule.onNodeWithTag(tag, useUnmergedTree = true).performTouchInput {
                down(center)
                repeat(10) { moveBy(Offset(0f, -6f)) }
                advanceEventTime(500)
                up()
            }
            rule.waitForIdle()
            assertTrue("$tag: the list scrolled", rule.runOnIdle { state.firstVisibleItemScrollOffset } > 20)
            assertEquals("not a tap", null, ui.headerMenu)
            scroll(-3000f)
        }
    }

    /** Small as the island is, the list goes as far as the finger on it. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun aFingerOnTheIslandScrollsAsFarAsItMoves() {
        show("list-header=D")
        statusBar(24)
        scroll(120f)
        val row = rule.runOnIdle { state.layoutInfo.visibleItemsInfo.last() }
        rule.onNodeWithTag("list-title", useUnmergedTree = true).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -10f)) }
            advanceEventTime(500)
            up()
        }
        rule.waitForIdle()
        val moved = row.offset - rule.runOnIdle { state.layoutInfo.visibleItemsInfo.first { it.index == row.index } }.offset
        assertTrue("$moved of 100", moved in 70..100)
    }

    /** Back above the sections, the island is small again: what shows under it takes its taps. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun aRowRightUnderTheIslandOpens() {
        first = 9
        show("list-header=D")
        statusBar(24)
        val island = box("island-section")
        scroll(-120f)
        val row = rule.runOnIdle { state.layoutInfo.visibleItemsInfo.first { it.key == "none/n1" } }
        scroll(row.offset + row.size - (island.bottom - 4f))
        rule.onNodeWithTag("screen").performTouchInput { click(Offset(200f, island.bottom - 10f)) }
        rule.waitForIdle()
        assertEquals(listOf("n1"), opened)
    }

    /** Scrolling a little recomposes nothing: the header moves by layout and drawing alone. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theMorphRecomposesNothing() {
        show("list-header=D")
        statusBar(24)
        fun changes() = Recomposer.runningRecomposers.value.sumOf { it.changeCount }
        val steps = (1..20).count { val before = changes(); scroll(4f); changes() != before }
        // (Rows coming in are composed, and the island's own parts once.)
        assertTrue("$steps of 20 steps recomposed", steps <= 8)
    }

    /** Glass is drawn again as the rows move, but nothing is composed for it (6XKp4yOX). */
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun glassRecomposesNothingAsTheListScrolls() {
        show("list-header=F", "list-header-through=B", "glass-islands", "islands=F", "list-groups=D")
        statusBar(24)
        fun changes() = Recomposer.runningRecomposers.value.sumOf { it.changeCount }
        val steps = (1..20).count { val before = changes(); scroll(4f); changes() != before }
        assertTrue("$steps of 20 steps recomposed", steps <= 8)
    }

    /** The island keeps its colour while a finger scrolls, with the switch; without it, it steps back. */
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun anIslandCanStayOpaqueWhileScrolling() {
        first = 9
        show("list-header=D", "islands=A")
        statusBar(24)
        val rest = at(206.dp, 40.dp)
        rule.runOnIdle { ui.listDragging = true }
        rule.waitForIdle()
        assertNotEquals(rest, at(206.dp, 40.dp))
        rule.runOnIdle { dev = DevState(on = dev.on + "islands-solid") }
        rule.waitForIdle()
        assertEquals(rest, at(206.dp, 40.dp))
    }

    /** Opened scrolled (back from a task, another account's list), it's the island at once. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun aListOpenedScrolledHasTheIsland() {
        first = 9
        show("list-header=D")
        statusBar(24)
        val title = box("list-title")
        assertTrue("$title", title.top >= 30f && title.bottom <= 24f + 6f + 53f)
        rule.onNodeWithTag("filter-bar", useUnmergedTree = true).assertIsNotDisplayed()
        rule.onNodeWithTag("island-section", useUnmergedTree = true).assertIsDisplayed()
    }

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theDarkerHeaderScrollsAwayOrStays() {
        show("list-header=E")
        statusBar(24)
        assertEquals(1, count("filter-bar"))
        scroll(300f)
        assertEquals(0, count("pill-title"))
        assertRowsBehindTheClock()
        scroll(-300f)
        rule.runOnIdle { dev = DevState(on = setOf("list-header=F")) }
        rule.waitForIdle()
        val more = top("more")
        val content = contentTop()
        assertTrue("the filters are on its ground", at(6.dp, top("filter-bar") + 20.dp) == at(6.dp, 6.dp))
        scroll(300f)
        assertEquals("it stays", more, top("more"))
        assertEquals("the filters don't", 0, count("filter-bar"))
        assertEquals(0, count("pill-title"))
        assertNotEquals(page, at(6.dp, 6.dp))
        // A tap on it never reaches the row under it.
        rule.onNodeWithTag("list-title", useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        rule.onNodeWithTag("more").performClick()
        rule.runOnIdle { assertNotEquals(null, ui.headerMenu); ui.headerMenu = null }
        scroll(-300f)
        assertEquals("the rows start under it", content, contentTop())
        assertTrue(content > more + 44.dp)
    }

    /** An area's icon is the list tree's square in its colour, a list's plain. */
    // @feature:areas.page
    @Test
    fun anAreasIconIsOnItsSquare() {
        show("list-header=D")
        assertEquals(0, count("area-icon"))
        rule.runOnIdle { area = true }
        rule.waitForIdle()
        assertEquals(1, count("area-icon"))
        assertEquals(MARK, rule.onNodeWithTag("area-icon", useUnmergedTree = true).getUnclippedBoundsInRoot().run { bottom - top })
    }

    /** Pulled down to search, the field comes over the header that stays. */
    // @feature:search.open-shortcut
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun thePulledSearchFieldComesOverTheHeaderThatStays() {
        show("list-header=F")
        statusBar(24)
        // Between the title and the buttons.
        val header = at(220.dp, 54.dp)
        rule.onNodeWithTag("tasks").performTouchInput {
            down(Offset(200f, 200f))
            repeat(15) { moveBy(Offset(0f, 10f)) }
        }
        rule.waitForIdle()
        assertNotEquals("the field is over the header", header, at(220.dp, 54.dp))
        assertTrue(at(220.dp, 54.dp).luminance() > 0.95f)
        rule.onNodeWithTag("tasks").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(header, at(220.dp, 54.dp))
    }

    /** They stayed over the status bar's own icons until the header had scrolled out. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theHeadersButtonsGoOnceThePillHasItsOwn() {
        show("list-header=off")
        statusBar(48)
        // ⋮'s dots, dark on the page: anywhere in its button above the pill (54 dp down).
        fun dots(): Boolean {
            val b = rule.onNodeWithTag("more").getUnclippedBoundsInRoot()
            val shot = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            rule.runOnIdle { view.draw(Canvas(shot)) }
            return with(rule.density) {
                (b.top.roundToPx().coerceAtLeast(0) until b.bottom.roundToPx()).filter { count("pill-more") == 0 || it < 50 }
                    .any { y -> (b.left.roundToPx() until b.right.roundToPx()).any { x -> Color(shot.getPixel(x, y)).luminance() < 0.3f } }
            }
        }
        assertTrue("⋮ in the header", dots())
        rule.runOnIdle { state.dispatchRawDelta(40f) }
        rule.waitForIdle()
        assertEquals("the pill has its own", 1, count("pill-more"))
        assertTrue("its place is over the status bar", top("more") < 30.dp)
        assertTrue("nothing of ⋮ over the status bar", !dots())
        rule.runOnIdle { state.dispatchRawDelta(-40f) }
        rule.waitForIdle()
        assertTrue("⋮ back in the header", dots())
    }
}
