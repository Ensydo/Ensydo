package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.PILL_GROWN
import kotlinx.coroutines.runBlocking

/**
 * The pill's section row (C3b, 3KkysFsI): it names the section under the pill, folds away in a part
 * without a heading (the Inbox's tasks after Pinned), and opens the sections' menu. Headings don't stick.
 */
class IslandSectionComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState

    private fun page() = rule.setContent {
        // The pill is the old header's (Off in Settings › Developer).
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListHeader, false)) { EnsydoTheme {
            state = rememberLazyListState()
            ListContent(
                ScreenState.Ready(sampleList),
                emptySet(),
                remember { Chrome() },
                PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                "route-list",
                state,
                {}, { _, _ -> }, {}, {}, {}, {}, {},
            )
        } }
    }

    private fun startOf(key: String?) = partStarts(sampleList, emptySet()).first { it.second == key }.first

    /** Item [index]'s top just above the grown pill's bottom (90 dp, 6 dp under the status bar: none here). */
    private fun scrollTo(index: Int) {
        val line = with(rule.density) { (6.dp + PILL_GROWN).roundToPx() }
        rule.runOnIdle { runBlocking { state.scrollToItem(index, -(line - 2)) } }
        rule.waitForIdle()
    }

    private fun said(name: String) =
        rule.onAllNodes(hasContentDescription("Section: $name. Double-tap for sections."), useUnmergedTree = true).fetchSemanticsNodes().size

    private fun saidAny() =
        rule.onAllNodes(hasTestTag("island-section"), useUnmergedTree = true).fetchSemanticsNodes()
            .count { n -> n.config.any { it.key.name == "ContentDescription" } }

    // @feature:views.jump-menu
    @Test
    fun the_pill_names_the_section_under_it_and_none_where_a_part_has_no_heading() {
        page()
        rule.waitForIdle()
        assertEquals(0, saidAny())
        scrollTo(startOf("pinned"))
        assertEquals(1, said("Pinned"))
        // The Inbox's tasks after Pinned: no section, the row folds away.
        scrollTo(startOf(null))
        assertEquals(0, saidAny())
        // Folded away, the row is no button (no stale menu from the pill's lower edge).
        rule.onNodeWithTag("island-section", useUnmergedTree = true).assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnClick))
        scrollTo(startOf("sec:s1"))
        assertEquals(1, said("This week"))
        // Headings don't stick: one "This week" heading, the list's own.
        assertEquals(1, rule.onAllNodes(hasTestTag("section-sec:s1"), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    // @feature:views.jump-menu
    @Test
    fun the_row_opens_the_sections_menu() {
        page()
        rule.waitForIdle()
        scrollTo(startOf("sec:s1"))
        rule.onNodeWithTag("island-section", useUnmergedTree = true).performClick()
        rule.onNodeWithTag("island-section-menu").assertExists()
        rule.onNodeWithTag("jump-section-sec:s2").performClick()
        rule.waitForIdle()
        assertTrue("Later's heading in sight", state.layoutInfo.visibleItemsInfo.any { it.index == startOf("sec:s2") })
    }
}
