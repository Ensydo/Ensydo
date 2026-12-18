package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.layout.Spacer
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.runBlocking
import androidx.compose.foundation.gestures.scrollBy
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

    private fun page() = rule.setContent {
        EnsydoTheme {
            Page(PageHead("Agents", LucidePaths.List, LocalColors.current.foreground), Chrome(), list) {
                items(40) { Spacer(Modifier.height(44.dp)) }
            }
        }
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
        assertTrue("the title starts before ⋮", title.right <= more.left)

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
}
