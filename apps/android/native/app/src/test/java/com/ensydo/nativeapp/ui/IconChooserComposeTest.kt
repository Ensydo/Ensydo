package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the icon picker hands back: `lucide:<name>`, `emoji:<emoji>`, null for the default. */
class IconChooserComposeTest : NotesComposeTest() {
    private val picks = mutableListOf<String?>()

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
        rule.onNodeWithTag("icon-reset").performClick()
        // Lucide's icons come from the assets, off the main thread.
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("icon-grid").fetchSemanticsNodes().isNotEmpty() }
        // It opened on the group of the icon it had; hearts are in the first one.
        rule.onNodeWithTag("icon-dumbbell").assertExists()
        rule.onNodeWithTag("icon-categories").performScrollToNode(hasTestTag("icon-categories-general"))
        rule.onNodeWithTag("icon-categories-general").performClick()
        rule.onNodeWithTag("icon-heart").performClick()
        rule.onNodeWithTag("icon-search").performScrollTo().performTextInput("cart")
        // (The search runs off the main thread.)
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("icon-shopping-cart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-shopping-cart").performClick()
        // The X empties the search; with nothing typed there's none.
        rule.onNodeWithTag("icon-search-clear").performClick()
        rule.onNodeWithTag("icon-search-clear").assertDoesNotExist()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("icon-heart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-type-emoji").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("emoji-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-search").performScrollTo().performTextInput("thumbs up")
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("emoji-👍").fetchSemanticsNodes().isNotEmpty() }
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
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("icon-biohazard").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-biohazard").assertIsSelected()
        assertEquals(emptyList<String?>(), picks)
        rule.onNodeWithTag("icon-categories-general").performClick()
        rule.onNodeWithTag("icon-heart").performClick()
        rule.onNodeWithTag("icon-categories").performScrollToNode(hasTestTag("icon-categories-recent"))
        rule.onNodeWithTag("icon-categories-recent").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("icon-biohazard").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-biohazard").assertIsNotSelected().performClick()
        assertEquals(listOf<String?>("lucide:heart", "lucide:biohazard"), picks)
    }
}
