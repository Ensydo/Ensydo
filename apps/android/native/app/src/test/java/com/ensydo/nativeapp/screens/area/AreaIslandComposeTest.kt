package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.PILL_GROWN
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** An area's page names the list under the pill there, as a list's sections (C3b, 3KkysFsI). */
class AreaIslandComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private val model = ListModel.parse(JSONObject(areaList()))

    private fun page() = rule.setContent {
        // The pill is the old header's (Off in Settings › Developer).
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListHeader, false)) { EnsydoTheme {
            state = rememberLazyListState()
            AreaListContent(model, remember { Chrome() }, state)
        } }
    }

    /** Item [index]'s top just above the grown pill's bottom. */
    private fun scrollTo(index: Int) {
        val line = with(rule.density) { (6.dp + PILL_GROWN).roundToPx() }
        rule.runOnIdle { runBlocking { state.scrollToItem(index, -(line - 2)) } }
        rule.waitForIdle()
    }

    private fun said(name: String) =
        rule.onAllNodes(hasContentDescription("Section: $name. Double-tap for sections."), useUnmergedTree = true).fetchSemanticsNodes().size

    // @feature:areas.page
    @Test
    fun the_pill_names_the_list_under_it_and_opens_the_lists_menu() {
        page()
        rule.waitForIdle()
        assertEquals(0, said("Chores"))
        scrollTo(rule.runOnIdle { state.layoutInfo.visibleItemsInfo.first { it.key == "head:list:chores" }.index } + 1)
        assertEquals(1, said("Chores"))
        // The row opens the menu of the area's lists, the one under the pill marked.
        rule.onNodeWithTag("island-section", useUnmergedTree = true).performClick()
        rule.onNodeWithTag("jump-section-list:chores", useUnmergedTree = true).assertIsSelected()
        rule.onNodeWithTag("jump-section-list:garden", useUnmergedTree = true).assertIsNotSelected()
    }
}
