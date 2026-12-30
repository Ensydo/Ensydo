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
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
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
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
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

/** A list and the header that stays over it (o3HRW6TE). */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class ListHeaderComposeTest : NotesComposeTest() {
    private val drops = mutableListOf<Pair<String, DropSlot>>()
    private val checked = mutableListOf<String>()
    private var folded by mutableStateOf(emptySet<String>())
    private val ui = Chrome()
    private lateinit var state: LazyListState
    private lateinit var view: android.view.View
    private var page = Color.Unspecified
    private var searches = 0
    private var area by mutableStateOf(false)

    private var model by mutableStateOf(sampleList)
    private val opened = mutableListOf<String>()

    private fun show() {
        rule.setContent {
            view = LocalView.current
            PhoneTouch { CompositionLocalProvider(LocalPageSearch provides { searches++ }, LocalPullSearch provides { }) { EnsydoTheme {
                val c = LocalColors.current
                page = c.background
                state = rememberLazyListState()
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

    // @feature:tasks.move
    @Test
    fun aRowDragsIntoAnotherSection() {
        show()
        hold("task-n1", 130f)
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("n1"), drops.map { it.first })
        assertTrue(drops[0].second.part, drops[0].second.part.startsWith("sec:"))
    }

    // @feature:tasks.swipe-actions
    @Test
    fun aRowSwipesToDone() {
        show()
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
    fun aFoldedSectionIsItsHeadingAlone() {
        show()
        val later = top("section-sec:s2")
        rule.runOnIdle { folded = setOf("s1") }
        rule.waitForIdle()
        rule.onNodeWithTag("task-a1").assertDoesNotExist()
        assertTrue("the next section moved up", top("section-sec:s2") < later - 100.dp)
    }

    /** The name's line fits its heading at 100 % and at a phone's largest text. */
    private fun nameFits() {
        show()
        val row = rule.onNode(hasTestTag("section-sec:s1") and inSight).getUnclippedBoundsInRoot()
        val name = rule.onAllNodesWithTag("heading-name", useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.boundsInRoot }.first { it.top >= row.top.value && it.bottom <= row.bottom.value + 40f }
        assertTrue("$name in $row", name.top >= row.top.value && name.bottom <= row.bottom.value)
    }

    // @feature:sections.manage
    @Test
    fun aSectionsNameFitsItsHeading() = nameFits()

    // @feature:sections.manage
    @Test
    @Config(fontScale = 2f)
    fun aSectionsNameFitsItsHeadingInLargeText() = nameFits()

    private fun scroll(dp: Float) {
        rule.runOnIdle { state.dispatchRawDelta(dp * rule.density.density) }
        rule.waitForIdle()
    }

    /** Where the list's first item under its header starts. */
    private fun contentTop(): Dp = with(rule.density) { state.layoutInfo.visibleItemsInfo.first { it.index == 1 }.offset.toDp() }

    /** A finger on a chip of the header scrolls the list. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun aFingerOnTheHeadersFiltersScrollsTheList() {
        show()
        statusBar(24)
        rule.onNodeWithTag("filter-completed", useUnmergedTree = true).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -6f)) }
            advanceEventTime(500)
            up()
        }
        rule.waitForIdle()
        assertTrue("the list scrolled", rule.runOnIdle { state.firstVisibleItemScrollOffset } > 20)
        assertEquals("not a tap", null, ui.headerMenu)
    }

    /** Scrolling a little recomposes nothing. */
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun scrollingUnderTheHeaderRecomposesNothing() {
        show()
        statusBar(24)
        fun changes() = Recomposer.runningRecomposers.value.sumOf { it.changeCount }
        val steps = (1..20).count { val before = changes(); scroll(4f); changes() != before }
        // (Rows coming in are composed.)
        assertTrue("$steps of 20 steps recomposed", steps <= 8)
    }

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h400dp-mdpi")
    fun theHeaderStaysAndItsFiltersDont() {
        show()
        statusBar(24)
        assertEquals(1, count("list-title"))
        assertEquals(1, count("filter-bar"))
        assertEquals("the filters are in it", 1, count("filter-completed"))
        assertTrue("clear of the status bar", top("more") >= 24.dp)
        rule.onNodeWithTag("view-options").performClick()
        rule.runOnIdle { assertEquals(HeaderMenu.View, ui.headerMenu); ui.headerMenu = null }
        rule.onNodeWithTag("page-search").performClick()
        rule.runOnIdle { assertEquals(1, searches) }
        val more = top("more")
        val content = contentTop()
        assertTrue("the filters are on its ground", at(6.dp, top("filter-bar") + 20.dp) == at(6.dp, 6.dp))
        scroll(300f)
        assertEquals("it stays", more, top("more"))
        assertEquals("the filters don't", 0, rule.onAllNodes(hasTestTag("filter-bar") and inSight).fetchSemanticsNodes().size)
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
        show()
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
        show()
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

}
