package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A list with a live read-only link shows the link mark after its title (the web's PageHeader
 * `list-link-mark`), named for TalkBack; a list without one, or once it's turned off, shows none.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ListLinkMarkComposeTest : NotesComposeTest() {
    private var model by mutableStateOf(sampleList)

    private fun page(name: String = "Work") = rule.setContent {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background)) {
                ListContent(
                    ScreenState.Ready(model.copy(name = name)), emptySet(), Chrome(), PageHead(name, LucidePaths.List, c.foreground), "route-list",
                    rememberLazyListState(), {}, { _, _ -> }, {}, {}, {}, {}, {},
                )
            }
        }
    }

    // @feature:share.view-link
    @Test
    fun aListWithALiveLinkShowsTheMarkByItsTitleUntilItsTurnedOff() {
        model = sampleList.copy(link = true)
        page()
        rule.onNodeWithTag("list-link-mark")
            .assertIsDisplayed()
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Anyone with the link can view this list")))
        val title = rule.onNodeWithTag("list-title", useUnmergedTree = true).getBoundsInRoot()
        val mark = rule.onNodeWithTag("list-link-mark").getBoundsInRoot()
        assertTrue("the mark follows the title: $mark vs $title", mark.left >= title.right)

        model = sampleList
        rule.waitForIdle()
        rule.onNodeWithTag("list-link-mark").assertDoesNotExist()
    }

    // A long name is cut short and the mark stays on screen after it.
    // @feature:share.view-link
    @Test
    fun aLongNameLeavesRoomForTheMark() {
        model = sampleList.copy(link = true)
        page("A list with a name far too long for one line on a phone's screen")
        rule.onNodeWithTag("list-link-mark").assertIsDisplayed()
        val more = rule.onNodeWithTag("more").getBoundsInRoot()
        val mark = rule.onNodeWithTag("list-link-mark").getBoundsInRoot()
        assertTrue("the mark ends before ⋮: $mark vs $more", mark.right <= more.left)
    }

    // The core's `link` is read; without it there's no mark.
    // @feature:share.view-link
    @Test
    fun theCoresLinkIsRead() {
        val json = """{"screen":"list","id":"l1","name":"Work","options":{"group":"none","sort":"manual","dir":"asc","doneMode":"off"},"parts":[]}"""
        assertFalse(ListModel.parse(JSONObject(json)).link)
        assertTrue(ListModel.parse(JSONObject(json.dropLast(1) + ""","link":true}""")).link)
    }
}
