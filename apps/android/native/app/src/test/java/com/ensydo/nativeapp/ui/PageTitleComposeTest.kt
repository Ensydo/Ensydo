package com.ensydo.nativeapp.ui

import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import androidx.core.graphics.get
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The page's title island (3KkysFsI): scrolled, the header's own title, its icon and name, moves
 * into the pill (no second title appears there), and goes back into the header at the top.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PageTitleComposeTest : NotesComposeTest() {
    private val list = LazyListState()
    private val ui = Chrome()
    private lateinit var view: View

    private fun page(more: Boolean = true) = rule.setContent {
        view = LocalView.current
        // The pill is the old header's (Off in Settings › Developer).
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListHeader, false)) { EnsydoTheme {
            Page(modifier = Modifier.background(LocalColors.current.background), head = PageHead("Agents", LucidePaths.List, LocalColors.current.foreground), ui = ui, listState = list, more = more) {
                items(40) { Spacer(Modifier.height(44.dp)) }
            }
        } }
    }

    @Test
    fun scrolledTheHeadersTitleMovesIntoThePill() {
        page()
        rule.onNodeWithTag("list-title").assertIsDisplayed()
        rule.onNodeWithTag("pill-title").assertDoesNotExist()

        rule.runOnIdle { runBlocking { list.scrollToItem(3) } }
        rule.waitForIdle()

        // One title: the header's, now in the pill, between the pill's top and bottom.
        rule.onNodeWithTag("pill-title", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("list-title", useUnmergedTree = true).assertDoesNotExist()
        val more = rule.onNodeWithTag("pill-more").getBoundsInRoot()
        val title = rule.onNodeWithTag("pill-title", useUnmergedTree = true).getBoundsInRoot()
        assertTrue("the title sits in the pill's row: $title vs $more", title.top >= more.top - 12.dp && title.bottom <= more.bottom + 12.dp)
        assertTrue("the title ends before ⋮", rule.onAllNodesWithText("Agents").fetchSemanticsNodes().single().boundsInRoot.right <= rule.onNodeWithTag("pill-more").fetchSemanticsNode().boundsInRoot.left)

        rule.runOnIdle { runBlocking { list.scrollToItem(0) } }
        rule.waitForIdle()
        rule.onNodeWithTag("pill-title").assertDoesNotExist()
        rule.onNodeWithTag("list-title").assertTextEquals("Agents")
    }

    @Test
    fun theTitleIsReadOnceAndEndsAtThePillsStartAsBigAsTheHeaderTimesItsScale() {
        page()
        val header = rule.onNodeWithTag("list-title").getBoundsInRoot()

        // A little past the pill's 10 dp: the header is still laid out, its title hidden.
        rule.runOnIdle { runBlocking { list.scrollBy(with(rule.density) { 20.dp.toPx() }) } }
        rule.waitForIdle()
        rule.onAllNodesWithText("Agents").assertCountEquals(1)

        val moved = rule.onNodeWithTag("pill-title", useUnmergedTree = true).getBoundsInRoot()
        assertEquals(32f, moved.left.value, 1f)
        val headerRow = rule.onAllNodesWithText("Agents").fetchSemanticsNodes().single().boundsInRoot
        val headerPx = with(rule.density) { (header.bottom - header.top).toPx() }
        assertTrue("the name is smaller in the pill", headerRow.height < headerPx)

        rule.runOnIdle { runBlocking { list.scrollToItem(0) } }
        rule.waitForIdle()
        rule.onAllNodesWithText("Agents").assertCountEquals(1)
        val back = rule.onNodeWithTag("list-title").getBoundsInRoot()
        assertEquals(header, back)
    }

    /** The darkest the pill's ⋮ is drawn: its ink, paler the less of it there is. */
    private fun ink(): Int {
        val at = rule.onNodeWithTag("pill-more").fetchSemanticsNode().boundsInRoot
        val shot = createBitmap(view.width, view.height)
        rule.runOnUiThread { view.draw(Canvas(shot)) }
        return (at.top.toInt() until at.bottom.toInt()).minOf { y -> (at.left.toInt() until at.right.toInt()).minOf { x -> Color.green(shot[x, y]) } }
    }

    /** While a finger scrolls the list the pill steps back, and it's there again once the finger's up. */
    // @feature:views.phone-chrome-fade
    @Test
    fun aFingerScrollingTheListMakesThePillStepBack() {
        page()
        rule.runOnIdle { runBlocking { list.scrollToItem(3) } }
        rule.waitForIdle()
        val there = ink()
        rule.onNodeWithTag("tasks").performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(0f, -30f)) }
        }
        rule.waitForIdle()
        assertTrue(ui.listDragging)
        assertTrue("paler: ${ink()} after $there", ink() > there + 60)
        rule.onNodeWithTag("tasks").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(false, ui.listDragging)
        assertEquals(there, ink())
    }

    /**
     * A page with nothing for ⋮ (Settings, Activity, the Bin: Sync now is the account sheet's,
     * sN06fpU9) has no ⋮, in the header or in the pill.
     */
    @Test
    fun aPageWithNothingForItsMenuHasNoMoreButton() {
        page(more = false)
        rule.onNodeWithTag("list-title").assertIsDisplayed()
        rule.onNodeWithTag("more").assertDoesNotExist()
        rule.runOnIdle { runBlocking { list.scrollToItem(3) } }
        rule.waitForIdle()
        rule.onNodeWithTag("pill-title", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("pill-more").assertDoesNotExist()
    }
}
