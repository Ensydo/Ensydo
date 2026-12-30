package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Test

/** An area's page has its lists in the jump menu, as a list its sections (C3b, 3KkysFsI). */
class AreaJumpComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private val model = ListModel.parse(JSONObject(areaList()))

    // @feature:areas.page
    // @feature:views.jump-menu
    @Test
    fun the_menu_has_the_areas_lists_and_marks_the_one_youre_in() {
        rule.setContent {
            EnsydoTheme {
                state = rememberLazyListState()
                AreaListContent(model, remember { Chrome() }, state)
            }
        }
        rule.waitForIdle()
        val chores = rule.runOnIdle { state.layoutInfo.visibleItemsInfo.first { it.key == "head:list:chores" }.index }
        // Its first task at the page's top, under the header.
        rule.runOnIdle { runBlocking { state.scrollToItem(chores + 1) } }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-section-list:chores", useUnmergedTree = true).assertIsSelected()
        rule.onNodeWithTag("jump-section-list:garden", useUnmergedTree = true).assertIsNotSelected()
    }
}
