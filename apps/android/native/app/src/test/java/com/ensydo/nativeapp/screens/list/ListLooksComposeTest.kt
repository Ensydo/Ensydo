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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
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

    private var model by mutableStateOf(sampleList)
    private val opened = mutableListOf<String>()

    private fun show(vararg on: String) {
        dev = DevState(on = on.toSet())
        rule.setContent {
            view = LocalView.current
            PhoneTouch { CompositionLocalProvider(LocalDev provides dev, LocalPageSearch provides { searches++ }, LocalPullSearch provides { }) { EnsydoTheme {
                val c = LocalColors.current
                page = c.background
                state = rememberLazyListState()
                CompositionLocalProvider(LocalSynced provides SettingsModel(swipes = mapOf("task" to RowSwipe("complete", "select")))) {
                    Box(Modifier.fillMaxSize().background(c.background).testTag("screen")) {
                        ListContent(
                            ScreenState.Ready(model), folded, ui, PageHead("Work", LucidePaths.List, c.violet500), "route-list", state,
                            { opened += it.id }, { t, _ -> checked += t.id }, {}, {}, {}, {}, {},
                            onDrop = { id, slot -> drops += id to slot },
                        )
                    }
                }
            } } }
        }
        rule.waitForIdle()
    }

    private fun top(tag: String): Dp = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot().top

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
            assertEquals("no strip while the header is there", 0, count("status-ground"))
            assertTrue("clear of the status bar", top("more") >= 24.dp)
            rule.onNodeWithTag("view-options").performClick()
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            // Search too when every page's header has it (the bar's trial).
            rule.onNodeWithTag("page-search").performClick()
            rule.runOnIdle { assertEquals(1, searches); searches = 0 }
            rule.onNodeWithTag("more").performClick()
            rule.runOnIdle { assertNotEquals(null, ui.headerMenu); ui.headerMenu = null }
            rule.runOnIdle { state.dispatchRawDelta(400f) }
            rule.waitForIdle()
            assertEquals(0, count("pill-title"))
            assertEquals("rows don't run under the clock", 1, count("status-ground"))
            rule.runOnIdle { state.dispatchRawDelta(-400f) }
            rule.waitForIdle()
        }
    }

    private fun scroll(dp: Float) {
        rule.runOnIdle { state.dispatchRawDelta(dp * rule.density.density) }
        rule.waitForIdle()
    }

    /** Where the list's first item under its header starts. */
    private fun contentTop(): Dp = with(rule.density) { state.layoutInfo.visibleItemsInfo.first { it.index == 1 }.offset.toDp() }

    /** The owner's header (o3HRW6TE) becomes the pill, whose section row still opens the sections. */
    // @feature:views.options
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theDarkerHeaderTurnsIntoThePill() {
        show("list-header=D")
        statusBar(24)
        for (name in listOf("Work", "Everything for the new flat before we move")) {
            rule.runOnIdle { model = sampleList.copy(name = name) }
            rule.waitForIdle()
            assertEquals(0, count("pill-title"))
            assertNotEquals("darker than the page", page, at(6.dp, 6.dp))
            assertEquals("the page's round corner is cut into it", page, at(206.dp, contentTop() - 8.dp))
            assertNotEquals("at its round corner", page, at(2.dp, contentTop() - 8.dp))
            rule.onNodeWithTag("view-options").performClick()
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            scroll(300f)
            assertEquals("one title in the pill", 1, rule.onAllNodesWithTag("pill-title", useUnmergedTree = true).fetchSemanticsNodes().size)
            assertEquals("the page's own colour behind the clock", page, at(6.dp, 6.dp))
            val pill = rule.onNodeWithTag("pill-title", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue("in the pill's row: $pill", pill.top >= 30f && pill.bottom <= 24f + 6f + 53f)
            assertTrue("clear of the pill's buttons", pill.right <= rule.onNodeWithTag("pill-page-search").fetchSemanticsNode().boundsInRoot.left)
            rule.onNodeWithTag("pill-view-options").performClick()
            rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
            rule.onNodeWithTag("island-section", useUnmergedTree = true).performClick()
            rule.waitForIdle()
            rule.onNodeWithTag("jump-section-sec:s1").performClick()
            rule.waitForIdle()
            assertEquals("the menu closed", 0, count("island-section-menu"))
            scroll(-3000f)
        }
    }

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theDarkerHeaderScrollsAwayOrStays() {
        show("list-header=E")
        statusBar(24)
        scroll(300f)
        assertEquals(0, count("pill-title"))
        assertEquals(1, count("status-ground"))
        assertEquals("rows don't run under the clock", page, at(6.dp, 6.dp))
        scroll(-300f)
        rule.runOnIdle { dev = DevState(on = setOf("list-header=F")) }
        rule.waitForIdle()
        val more = top("more")
        val filters = contentTop()
        scroll(300f)
        assertEquals("it stays", more, top("more"))
        assertEquals(0, count("pill-title"))
        assertNotEquals(page, at(6.dp, 6.dp))
        // A tap on it never reaches the row under it.
        rule.onNodeWithTag("list-title", useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        rule.onNodeWithTag("more").performClick()
        rule.runOnIdle { assertNotEquals(null, ui.headerMenu); ui.headerMenu = null }
        scroll(-300f)
        assertEquals("the rows start under it", filters, contentTop())
        assertTrue(filters > more + 44.dp)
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
        show()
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
