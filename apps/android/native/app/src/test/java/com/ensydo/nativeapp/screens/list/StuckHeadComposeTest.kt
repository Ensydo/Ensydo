package com.ensydo.nativeapp.screens.list

import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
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
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Under the header that stays the title of the section you're in stays too (6aetNYqr; ui/StuckHead.kt). */
@Config(qualifiers = "w412dp-h440dp-mdpi")
class StuckHeadComposeTest : NotesComposeTest() {
    private lateinit var view: View
    private lateinit var state: LazyListState
    private var folded by mutableStateOf(emptySet<String>())
    private var header by mutableStateOf("F")
    private val ui = Chrome()

    /** The laid-out px of the header with its status bar: where the titles stay is just above its end. */
    private val line = 104

    private fun show() {
        rule.setContent {
            view = LocalView.current
            state = rememberLazyListState()
            CompositionLocalProvider(LocalDev provides DevState(on = setOf("list-header=$header")), LocalMotion provides Motion(reduced = true), LocalPageSearch provides {}) {
                EnsydoTheme {
                    CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                            ListContent(
                                ScreenState.Ready(sampleDoneList), folded, ui, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", state,
                                {}, { _, _ -> }, {}, {}, {}, { folded = if (it in folded) folded - it else folded + it }, {},
                                sections = SectionActions({ _, _ -> }, { _, _ -> }, {}), notesCore = FakeNotesCore(),
                            )
                        }
                    }
                }
            }
        }
        rule.runOnIdle {
            ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 32, 0, 0)).build())
        }
        rule.waitForIdle()
    }

    /** From the top to [y] dp, in one frame, as a jump to a task or a section goes. */
    private fun scrollTo(y: Int) {
        rule.runOnIdle { state.dispatchRawDelta(-9999f); state.dispatchRawDelta(y.toFloat()) }
        rule.waitForIdle()
    }

    /** (The next titles are composed ahead of time, and not placed yet.) */
    private val placed = SemanticsMatcher("placed") { it.layoutInfo.isPlaced }
    private val stays = hasAnyAncestor(hasTestTag("stuck-head")) and placed

    /** The title that stays of [section], null: none does. */
    private fun stuck(section: String) = rule.onAllNodes(hasTestTag("section-$section") and stays).fetchSemanticsNodes().singleOrNull()?.boundsInRoot

    /** The place of [section]'s title in the list. */
    private fun own(section: String) = rule.onAllNodes(hasTestTag("section-$section") and !hasAnyAncestor(hasTestTag("stuck-head"))).fetchSemanticsNodes().singleOrNull()?.boundsInRoot

    private fun top(key: String) = state.layoutInfo.visibleItemsInfo.first { it.key == key }.offset

    // @feature:views.options
    @Test
    fun itsTitleStaysUnderTheHeaderUntilTheNextPushesItOut() {
        show()
        for (s in listOf("pinned", "sec:s1", "sec:s2")) assertNull(s, stuck(s))
        scrollTo(330)
        val at = stuck("sec:s1")!!
        assertEquals(line, at.top.toInt())
        // A little further it's where it was, though its tasks went on.
        rule.runOnIdle { state.dispatchRawDelta(20f) }
        assertEquals(at, stuck("sec:s1"))
        // The room before the next section is at its lower edge: from there on it goes with the tasks.
        rule.runOnIdle { state.dispatchRawDelta(top("gap:sec:s2") - at.bottom + 10) }
        assertEquals(at.top - 10, stuck("sec:s1")!!.top, 1f)
        rule.runOnIdle { state.dispatchRawDelta(-10f) }
        assertEquals(at.top, stuck("sec:s1")!!.top, 1f)
    }

    /** What TalkBack reads of [section]'s title: its headings that are there and seen. */
    private fun headings(section: String): List<AccessibilityNodeInfo> {
        val ids = rule.onAllNodes(hasTestTag("section-$section") or hasAnyAncestor(hasTestTag("section-$section")), useUnmergedTree = true).fetchSemanticsNodes().map { it.id }
        return rule.runOnIdle { ids.mapNotNull { view.accessibilityNodeProvider.createAccessibilityNodeInfo(it) }.filter { it.isHeading && it.isVisibleToUser } }
    }

    /** One heading for TalkBack, not two, wherever the title is; and none that's only ready for later. */
    @Test
    fun talkBackReadsItsTitleOnce() {
        show()
        for (y in listOf(0, 200, 330, 350, 480)) {
            scrollTo(y)
            for (s in listOf("sec:s1", "sec:s2")) {
                val there = stuck(s) ?: own(s)?.takeIf { it.top >= line && it.bottom < 440 }
                val read = headings(s).size
                // (Partly out of sight: read or not, never twice.)
                if (there != null) assertEquals("$s at $y", 1, read) else assertTrue("$s at $y", read <= 1)
            }
        }
    }

    /** A jump within one frame: neither two titles nor none, whichever stayed before it. */
    @Test
    fun aJumpLeavesOneTitle() {
        show()
        repeat(3) {
            scrollTo(330)
            assertNotNull(stuck("sec:s1"))
            scrollTo(200)
            assertNull(stuck("sec:s1"))
            assertEquals(top("head:sec:s1").toFloat(), own("sec:s1")!!.top, 1f)
        }
    }

    @Test
    fun underAnotherHeaderNoneStays() {
        header = "D"
        show()
        scrollTo(330)
        rule.onAllNodes(hasTestTag("stuck-head")).assertCountEquals(0)
    }

    // @feature:sections.manage
    @Test
    fun aTapFoldsItAndItStaysWhereItIs() {
        show()
        scrollTo(330)
        val at = stuck("sec:s1")!!
        rule.onAllNodes(hasTestTag("section-sec:s1") and stays)[0].performTouchInput { click(Offset(40f, height / 2f)) }
        await { state.layoutInfo.visibleItemsInfo.none { it.key == "sec:s1/a1" } }
        rule.waitForIdle()
        assertEquals(at.top, (stuck("sec:s1") ?: own("sec:s1")!!).top, 1f)
    }

    // @feature:sections.manage
    @Test
    fun itsMenuOpens() {
        show()
        scrollTo(330)
        rule.onAllNodes(hasTestTag("section-menu-s1") and stays)[0].performTouchInput { click() }
        await { count("section-menu-sheet") + count("section-menu-dropdown") > 0 }
    }

    /** A finger on the title scrolls the page as on a task; a tap beside its words opens nothing under it. */
    @Test
    fun aFingerOnItScrollsThePage() {
        show()
        scrollTo(330)
        val before = top("head:sec:s2")
        rule.onAllNodes(hasTestTag("stuck-head") and placed)[0].performTouchInput { swipe(Offset(200f, 20f), Offset(200f, 80f), 200) }
        rule.waitForIdle()
        assertTrue(top("head:sec:s2") > before)
    }

    /** Pulled far down in one go, past where its section's title is back in the list, the page keeps following the finger. */
    @Test
    fun aLongPullOnItGoesOn() {
        show()
        scrollTo(330)
        scrollTo(330 + top("head:sec:s2") - 100)
        val before = top("head:sec:s2")
        assertNotNull(stuck("sec:s2"))
        val head = rule.onAllNodes(hasTestTag("stuck-head") and placed)[0].fetchSemanticsNode().boundsInRoot
        rule.onRoot().performTouchInput {
            down(Offset(200f, head.center.y))
            repeat(15) { moveBy(Offset(0f, 20f)) }
        }
        rule.waitForIdle()
        val far = top("head:sec:s2")
        assertTrue("$far", far > before + 250)
        rule.onRoot().performTouchInput { moveBy(Offset(0f, -40f)); advanceEventTime(300); moveBy(Offset.Zero); up() }
        rule.waitForIdle()
        assertEquals(far - 40f, top("head:sec:s2").toFloat(), 2f)
    }

    /** Renamed from its title that stays, the section comes into sight with its field: the second time too. */
    // @feature:sections.manage
    @Test
    fun aSecondRenameComesIntoSightToo() {
        show()
        repeat(2) {
            scrollTo(330)
            assertNotNull(stuck("sec:s1"))
            rule.onAllNodes(hasTestTag("section-menu-s1") and stays)[0].performTouchInput { click() }
            await { count("section-rename") > 0 }
            rule.onNodeWithTag("section-rename").performClick()
            await { stuck("sec:s1") == null && count("section-name-field") > 0 }
            rule.onNodeWithTag("section-name-field").performImeAction()
            await { count("section-name-field") == 0 }
        }
    }

    /** Where no title stays any more (another header, a board), + may go up to the header again. */
    @Test
    fun withoutItNothingIsCovered() {
        header = "D"
        show()
        scrollTo(330)
        val plain = ui.plus.top
        header = "F"
        rule.waitForIdle()
        assertTrue(ui.plus.top > plain)
        header = "D"
        rule.waitForIdle()
        assertEquals(plain, ui.plus.top, 1f)
    }

    /** What's under the title is no place to let go: the title is, and a drag scrolls from its lower edge on. */
    // @feature:tasks.drag-reorder
    @Test
    fun aDragKnowsWhatItCovers() {
        show()
        val before = ui.plus.top
        scrollTo(330)
        val at = stuck("sec:s1")!!
        assertEquals(before + at.bottom - line - 8, ui.plus.top, 1f)
        scrollTo(0)
        assertEquals(before, ui.plus.top, 1f)
    }

    @Test
    fun theTitleIsTheDropTargetInItsPlacesStead() {
        val items = listOf(LaidOut("head:sec:s1", -40, 0), LaidOut("sec:s1/a1", 0, 44))
        assertEquals(items, null.over(items))
    }
}
