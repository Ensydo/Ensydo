package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/** What the icon picker hands back: `lucide:<name>`, `emoji:<emoji>`, null for the default. */
class IconChooserComposeTest : NotesComposeTest() {
    private val picks = mutableListOf<String?>()

    // The recents are read before the picker opens: they're kept for the whole process, so an earlier test's
    // were still there until the picker's own read ended. Recent then went, and the row scrolled back to the
    // picked group, away from the chip a test had just scrolled to.
    @Before
    fun recentsRead() = runBlocking { Icons.load(ApplicationProvider.getApplicationContext()) }

    // @feature:tasks.emoji-icons
    @Test
    fun icons_and_emoji_are_picked_searched_and_reset() {
        rule.setContent {
            EnsydoTheme {
                // As a page holds it: in a scroller, the value what was picked.
                var value by remember { mutableStateOf<String?>("lucide:dumbbell") }
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    IconChooser(value, LocalColors.current.foreground) { picks += it; value = it }
                }
            }
        }
        // TalkBack has a name for both choices, which nothing on the screen says.
        rule.onNodeWithTag("icon-type").assertContentDescriptionEquals("Icon type")
        rule.onNodeWithTag("icon-reset").performClick()
        // Lucide's icons come from the assets, off the main thread.
        rule.await { rule.onAllNodesWithTag("icon-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-categories").assertContentDescriptionEquals("Icon category")
        // It opened on the group of the icon it had; hearts are in the first one.
        rule.onNodeWithTag("icon-dumbbell").assertExists()
        rule.onNodeWithTag("icon-categories").performScrollToNode(hasTestTag("icon-categories-general"))
        rule.onNodeWithTag("icon-categories-general").performClick()
        rule.onNodeWithTag("icon-heart").performClick()
        rule.onNodeWithTag("icon-search").performScrollTo().performTextInput("cart")
        // (The search runs off the main thread.)
        rule.await { rule.onAllNodesWithTag("icon-shopping-cart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-shopping-cart").performClick()
        // The X empties the search; with nothing typed there's none.
        rule.onNodeWithTag("icon-search-clear").performClick()
        rule.onNodeWithTag("icon-search-clear").assertDoesNotExist()
        rule.await { rule.onAllNodesWithTag("icon-heart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-type-emoji").performClick()
        rule.await { rule.onAllNodesWithTag("emoji-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-search").performScrollTo().performTextInput("thumbs up")
        rule.await { rule.onAllNodesWithTag("emoji-👍").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-👍").performClick()
        assertEquals(listOf(null, "lucide:heart", "lucide:shopping-cart", "emoji:👍"), picks)
    }

    /** A list's icon that no group has is there when the picker opens, picked, and stays to go back to. */
    // @feature:tasks.emoji-icons
    @Test
    fun an_icon_in_no_group_stays() {
        rule.setContent {
            EnsydoTheme {
                var value by remember { mutableStateOf<String?>("lucide:biohazard") }
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    IconChooser(value, LocalColors.current.foreground) { picks += it; value = it }
                }
            }
        }
        rule.await { rule.onAllNodesWithTag("icon-biohazard").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-biohazard").assertIsSelected()
        assertEquals(emptyList<String?>(), picks)
        rule.onNodeWithTag("icon-categories-general").performClick()
        rule.onNodeWithTag("icon-heart").performClick()
        rule.onNodeWithTag("icon-categories").performScrollToNode(hasTestTag("icon-categories-recent"))
        rule.onNodeWithTag("icon-categories-recent").performClick()
        rule.await { rule.onAllNodesWithTag("icon-biohazard").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-biohazard").assertIsNotSelected().performClick()
        assertEquals(listOf<String?>("lucide:heart", "lucide:biohazard"), picks)
    }
}
