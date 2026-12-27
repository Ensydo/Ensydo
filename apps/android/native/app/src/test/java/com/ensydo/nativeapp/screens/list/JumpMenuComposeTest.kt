package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalSyncNotice
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SyncNoticeView
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The jump menu (feature `views.jump-menu`): the list's sections with their counts, to the top and the bottom. */
class JumpMenuComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState

    private val ui = Chrome()

    private fun page(notice: SyncNoticeView? = null) = rule.setContent {
        EnsydoTheme {
            state = rememberLazyListState()
            CompositionLocalProvider(LocalSyncNotice provides notice) {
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

    // To the top and to the bottom side by side, filling the menu's width (the web's jump arrows).
    // @feature:views.jump-menu
    @Test
    fun the_arrows_sit_side_by_side_across_the_menu() {
        page()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        val up = rule.onNodeWithTag("jump-top").getUnclippedBoundsInRoot()
        val down = rule.onNodeWithTag("jump-bottom").getUnclippedBoundsInRoot()
        val section = rule.onNodeWithTag("jump-section-sec:s3").getUnclippedBoundsInRoot()
        assertEquals("on one line", up.top.value, down.top.value, 0.5f)
        assertTrue("the way up first", up.right <= down.left)
        assertTrue("together as wide as the entries", up.left <= section.left + 8f.dp && down.right >= section.right - 8f.dp)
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
