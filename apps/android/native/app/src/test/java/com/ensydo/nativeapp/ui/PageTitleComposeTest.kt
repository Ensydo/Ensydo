package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.core.graphics.get
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A page's header (3KkysFsI): its title is read once, and stays as the page scrolls. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PageTitleComposeTest : NotesComposeTest() {
    private val list = LazyListState()

    private fun page(more: Boolean = true) = rule.setContent {
        EnsydoTheme {
            Page(modifier = Modifier.background(LocalColors.current.background), head = PageHead("Agents", LucidePaths.List, LocalColors.current.foreground), ui = remember { Chrome() }, listState = list, more = more) {
                items(40) { Spacer(Modifier.height(44.dp)) }
            }
        }
    }

    @Test
    fun theTitleIsReadOnceAndStaysAsThePageScrolls() {
        page()
        rule.onNodeWithTag("list-title").assertTextEquals("Agents")
        val header = rule.onNodeWithTag("list-title").getBoundsInRoot()
        for (to in listOf(3, 0)) {
            rule.runOnIdle { runBlocking { list.scrollToItem(to) } }
            rule.waitForIdle()
            rule.onAllNodesWithText("Agents").assertCountEquals(1)
            assertEquals(header, rule.onNodeWithTag("list-title").assertIsDisplayed().getBoundsInRoot())
        }
    }

    /** A page with nothing for ⋮ (Settings, Activity, the Bin: Sync now is the account sheet's, sN06fpU9) has none. */
    @Test
    fun aPageWithNothingForItsMenuHasNoMoreButton() {
        page(more = false)
        rule.onNodeWithTag("list-title").assertIsDisplayed()
        rule.onNodeWithTag("more").assertDoesNotExist()
        rule.runOnIdle { runBlocking { list.scrollToItem(3) } }
        rule.waitForIdle()
        rule.onNodeWithTag("more").assertDoesNotExist()
    }
}
