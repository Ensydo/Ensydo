package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.DevState
import androidx.core.graphics.get
import androidx.core.graphics.createBitmap
import androidx.compose.ui.platform.LocalView
import androidx.compose.runtime.mutableStateOf
import android.view.View
import android.graphics.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.ColumnsJump
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalSyncNotice
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SyncNoticeView
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The jump menu (feature `views.jump-menu`): the list's sections with their counts, to the top and the bottom. */
class JumpMenuComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState

    private val ui = Chrome()

    private var dev by mutableStateOf(DevState())

    private fun page(notice: SyncNoticeView? = null) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background))
            state = rememberLazyListState()
            CompositionLocalProvider(LocalSyncNotice provides notice, LocalDev provides dev) {
                ListContent(
                    ScreenState.Ready(sampleList),
                    emptySet(),
                    ui,
                    PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                    "route-list",
                    state,
                    {}, { _, _ -> }, {}, {}, {}, {}, {},
                )
            }
        }
    }

    @Test
    fun the_rows_are_the_sections_with_the_cores_counts() {
        val rows = jumpSections(sampleList)
        assertEquals(listOf("This week", "Later", "Someday"), rows.map { it.name })
        assertEquals(sampleList.parts.filter { it.head is PartHead.Section }.map { it.open }, rows.map { it.count })
        // Completed, while it shows as a section, comes last and is worded by the app.
        val withDone = sampleList.copy(parts = sampleList.parts + ListPart("done", PartHead.Completed, emptyList(), 4))
        assertEquals(JumpSection("done", null, 4), jumpSections(withDone).last())
    }

    // @feature:views.jump-menu
    @Test
    fun a_section_picked_scrolls_its_heading_up_and_the_arrows_go_to_the_ends() {
        page()
        rule.waitForIdle()
        // At the top: the menu's way up is greyed.
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-top").assertIsNotEnabled()
        rule.onNodeWithTag("jump-section-sec:s3").performClick()
        rule.waitForIdle()
        val heading = headingIndex(sampleList, emptySet(), "sec:s3")!!
        // (The last section can't reach the top: the list's end stops it.)
        assertTrue("scrolled", state.firstVisibleItemIndex > 0)
        assertTrue("its heading in sight", state.layoutInfo.visibleItemsInfo.any { it.index == heading })
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-top").performClick()
        rule.waitForIdle()
        assertEquals(0, state.firstVisibleItemIndex)
    }

    // The sync-limit banner over the rows moves no index: a section picked is the one scrolled to
    // (it was an item of its own, and the jump landed on the row above the heading).
    // @feature:sections.jump-outline
    @Test
    fun a_section_picked_under_the_sync_banner_lands_on_its_heading() {
        page(SyncNoticeView(SyncLimit.Writes) {})
        rule.waitForIdle()
        rule.onNodeWithTag("sync-notice").assertExists()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-section-sec:s2").performClick()
        rule.waitForIdle()
        val heading = headingIndex(sampleList, emptySet(), "sec:s2")!!
        assertEquals("head:sec:s2", state.layoutInfo.visibleItemsInfo.single { it.index == heading }.key)
    }

    /** How many sections of three rows each [plain]'s page has; another number is another page. */
    private var sections by mutableIntStateOf(0)

    /** A page with [sections], opened scrolled to row [at]. */
    private fun plain(at: Int = 0) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background))
            key(sections) {
                val n = sections
                state = rememberLazyListState(at)
                val jump = PageJump(n, 0, { "s${(state.firstVisibleItemIndex - 1) / 4}" }, { k -> 1 + 4 * k.drop(1).toInt() }) {
                    List(n) { JumpSection("s$it", "Section $it", 3) }
                }
                Page(PageHead("Page", LucidePaths.List, LocalColors.current.foreground), remember { Chrome() }, state, jump = jump) {
                    items(maxOf(n * 4, 40)) { Box(Modifier.fillMaxWidth().height(44.dp)) }
                }
            }
        }
    }

    private fun onScreen(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().let { Rect(it.positionOnScreen, it.size.toSize()) }

    /** Opens the menu: the button's circle, the panel and its two ends, on the screen. */
    private fun opened(): List<Rect> {
        rule.waitForIdle()
        val button = onScreen("jump-menu-button")
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.waitForIdle()
        return listOf(button) + listOf("jump-menu", "jump-top", "jump-bottom").map(::onScreen)
    }

    /** On the button's left, bottoms level, all on the screen; the ends a finger tall, side by side at the panel's foot. */
    private fun assertPlace(at: List<Rect>) {
        val (button, panel, up, down) = at
        assertTrue("$panel left of $button", panel.right <= button.left)
        assertEquals("bottoms level", button.bottom, panel.bottom, 2f)
        assertTrue("$panel on the screen", panel.left >= 0 && panel.top >= 0)
        val finger = with(rule.density) { 48.dp.toPx() }
        for (end in listOf(up, down)) {
            assertEquals(finger, end.height, 1.5f)
            assertTrue("$end wide enough", end.width >= finger)
            assertTrue("$end in $panel", end.left >= panel.left && end.right <= panel.right && end.bottom <= panel.bottom)
        }
        assertEquals("on one line", up.top, down.top, 0.5f)
        assertTrue("the way up first", up.right <= down.left)
        assertEquals("as wide", up.width, down.width, 2f)
        val edge = with(rule.density) { 8.dp.toPx() } + 1
        assertTrue("together across the panel", up.left - panel.left <= edge && panel.right - down.right <= edge)
    }

    // The menu's two ends are at the same spot on every page, however many sections stand over them.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun the_ends_are_at_the_same_spot_with_none_three_and_thirty_sections() {
        plain()
        val ends = listOf(0, 3, 30).map { n ->
            sections = n
            val at = opened()
            assertPlace(at)
            at.drop(2)
        }
        assertEquals("three as none", ends[0], ends[1])
        assertEquals("thirty as none", ends[0], ends[2])
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w320dp-h480dp", fontScale = 2f)
    fun it_fits_a_small_phone_with_large_text() {
        sections = 30
        plain()
        assertPlace(opened())
    }

    // A folded phone's cover, or a split screen: the panel is narrow, its ends still a finger wide.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w280dp-h600dp")
    fun it_fits_a_very_narrow_window() {
        sections = 30
        plain()
        assertPlace(opened())
    }

    /** Puts a finger on the button, holds, slides it to the middle of [tag] (or [by] beside it) and keeps it there. */
    private fun slideTo(tag: String, by: Offset = Offset.Zero) {
        rule.waitForIdle()
        val button = onScreen("jump-menu-button")
        rule.onNodeWithTag("jump-menu-button").performTouchInput { down(center) }
        rule.waitForIdle()
        val to = onScreen(tag).center + by - button.topLeft
        rule.onNodeWithTag("jump-menu-button").performTouchInput {
            moveTo((center + to) / 2f)
            moveTo(to)
        }
        rule.waitForIdle()
    }

    private fun letGo() {
        rule.onNodeWithTag("jump-menu-button").performTouchInput { up() }
        rule.waitForIdle()
    }

    // Hold the button, slide to a section, let go: one movement.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun held_and_slid_a_section_is_picked_as_the_finger_lets_go() {
        sections = 30
        plain()
        slideTo("jump-section-s5")
        assertEquals("nothing moves while it's held", 0, state.firstVisibleItemIndex)
        letGo()
        rule.onNodeWithTag("jump-menu").assertDoesNotExist()
        assertEquals(1 + 4 * 5, state.firstVisibleItemIndex)
        // An end the same.
        slideTo("jump-top")
        letGo()
        assertEquals(0, state.firstVisibleItemIndex)
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun let_go_beside_the_names_nothing_is_picked() {
        sections = 30
        plain(at = 2)
        slideTo("jump-menu", by = Offset(0f, -2000f))
        letGo()
        rule.onNodeWithTag("jump-menu").assertDoesNotExist()
        assertEquals(2, state.firstVisibleItemIndex)
    }

    // A board at its first column: that end is greyed, to a slide as to a tap.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun let_go_on_a_greyed_end_nothing_is_picked() {
        val went = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                val scroll = rememberScrollState()
                Box(Modifier.fillMaxSize()) {
                    Row(Modifier.fillMaxSize().horizontalScroll(scroll)) { Box(Modifier.width(2000.dp)) }
                    ColumnsJump(scroll, null, { emptyList() }, { null }, {}, { went += "first" }, { went += "last" }, Modifier.align(Alignment.BottomEnd))
                }
            }
        }
        for (end in listOf("jump-first", "jump-last")) {
            slideTo(end)
            letGo()
            rule.onNodeWithTag("jump-menu").assertDoesNotExist()
        }
        assertEquals(listOf("last"), went)
    }

    // A finger is never quite still: a tap that moves a little leaves the panel open.
    // @feature:views.jump-menu
    @Test
    fun a_shaky_tap_opens_it() {
        plain()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performTouchInput {
            down(center)
            moveBy(Offset(4.dp.toPx(), 4.dp.toPx()))
            up()
        }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu").assertIsDisplayed()
    }

    // A slide the system takes away (the back gesture) picks nothing.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun a_slide_taken_away_picks_nothing() {
        sections = 30
        plain()
        slideTo("jump-section-s5")
        rule.onNodeWithTag("jump-menu-button").performTouchInput { cancel() }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu").assertDoesNotExist()
        assertEquals(0, state.firstVisibleItemIndex)
    }

    // The finger at the names' lower edge brings more of them.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun at_the_edge_the_names_scroll_under_the_finger() {
        sections = 30
        plain()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performTouchInput { down(center) }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-section-s29").assertDoesNotExist()
        val button = onScreen("jump-menu-button")
        val names = onScreen("jump-sections")
        rule.onNodeWithTag("jump-menu-button").performTouchInput { moveTo(Offset(names.center.x, names.bottom - 4) - button.topLeft) }
        // Until its end, where it stops.
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("jump-section-s29").fetchSemanticsNodes().isNotEmpty() }
        rule.waitForIdle()
        letGo()
        rule.onNodeWithTag("jump-menu").assertDoesNotExist()
        assertTrue("the last section in sight", state.layoutInfo.visibleItemsInfo.any { it.index == 1 + 4 * 29 })
    }

    // TalkBack and a keyboard click it: that opens and closes the panel without a finger.
    // @feature:views.jump-menu
    @Test
    fun a_click_without_a_finger_opens_it() {
        plain()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("jump-menu").assertIsDisplayed()
        rule.onNodeWithTag("jump-menu-button").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu").assertDoesNotExist()
    }

    // @feature:views.jump-menu
    @Test
    fun a_long_choice_starts_at_the_section_youre_in() {
        sections = 30
        plain(at = 1 + 4 * 20)
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-section-s20").assertIsSelected().assertIsDisplayed()
        // In the middle, with its neighbours on both sides.
        assertEquals(onScreen("jump-sections").center.y, onScreen("jump-section-s20").center.y, 2f)
        rule.onNodeWithTag("jump-sections").performScrollToNode(hasTestTag("jump-section-s2"))
        rule.onNodeWithTag("jump-section-s2").performClick()
        rule.waitForIdle()
        assertEquals(1 + 4 * 2, state.firstVisibleItemIndex)
        // At the top one end is greyed, but there.
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-top").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-top").assertIsDisplayed().assertIsNotEnabled()
        rule.onNodeWithTag("jump-bottom").assertIsEnabled()
    }

    private fun picture(name: String) {
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.waitForIdle()
        captureScreenRoboImage("screenshots/jump-menu-$name.png")
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun a_lists_picture() {
        page()
        picture("list-light")
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h600dp-night-xxhdpi")
    fun a_long_choices_picture() {
        sections = 30
        plain(at = 1 + 4 * 20)
        picture("long-dark")
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun a_slides_picture() {
        sections = 30
        plain(at = 1 + 4 * 20)
        slideTo("jump-section-s18")
        captureScreenRoboImage("screenshots/jump-menu-slide-light.png")
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w320dp-h480dp-xxhdpi", fontScale = 2f)
    fun large_texts_picture_on_a_small_phone() {
        sections = 30
        plain(at = 1 + 4 * 20)
        picture("small-phone-large-text-light")
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun a_picture_without_sections() {
        plain()
        picture("ends-light")
    }

    /** While a finger scrolls the list the button steps back, unless it's to stay as it is (Settings › Developer). */
    // @feature:views.phone-chrome-fade
    @Test
    fun the_button_steps_back_while_a_finger_scrolls() {
        lateinit var view: View
        dev = DevState()
        rule.setContent { view = LocalView.current; EnsydoTheme { CompositionLocalProvider(LocalDev provides dev) { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
            Page(PageHead("Page", LucidePaths.List, LocalColors.current.foreground), ui, rememberLazyListState(), jump = PageJump(1, 0, { null }, { 1 }) { listOf(JumpSection("s", "Section", 3)) }) {
                items(40) { Box(Modifier.fillMaxWidth().height(44.dp)) }
            }
        } } } }
        rule.waitForIdle()
        /** The darkest the button is drawn: its icon's ink, paler the less of it there is. */
        fun ink(): Int {
            val at = rule.onNodeWithTag("jump-menu-button").fetchSemanticsNode().boundsInRoot
            val shot = createBitmap(view.width, view.height)
            rule.runOnUiThread { view.draw(Canvas(shot)) }
            return (at.top.toInt() until at.bottom.toInt()).minOf { y -> (at.left.toInt() until at.right.toInt()).minOf { x -> android.graphics.Color.green(shot[x, y]) } }
        }
        val there = ink()
        rule.onNodeWithTag("tasks").performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(0f, -30f)) }
        }
        rule.waitForIdle()
        assertTrue(ui.listDragging)
        assertTrue("paler: ${ink()} after $there", ink() > there + 60)
        rule.runOnIdle { dev = dev.with(DevSwitches.IslandsSolid, true) }
        rule.waitForIdle()
        assertEquals("it stays as it is", there, ink())
        rule.runOnIdle { dev = DevState() }
        rule.onNodeWithTag("tasks").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(false, ui.listDragging)
        assertEquals(there, ink())
    }

    // The undo message has its place meanwhile (xCgmsmQJ).
    // @feature:views.jump-menu
    @Test
    fun the_button_steps_aside_for_a_message() {
        page()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").assertExists()
        rule.runOnIdle { ui.messages++ }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").assertDoesNotExist()
        rule.runOnIdle { ui.messages-- }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").assertExists()
    }
}
