package com.ensydo.nativeapp.screens.tags

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.view.ViewPageModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FakeColorPicker
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A tag's page: its ⋮ rows (colour, Rename, Remove from all tasks), its sheets, and its colour from the core's model. */
class TagPageComposeTest : NotesComposeTest() {
    private val removed = mutableListOf<String>()
    private val renamed = mutableListOf<String>()
    private val coloured = mutableListOf<Pair<String, String?>>()
    private var done = 0
    private var closed = 0

    // @feature:tags.view
    @Test
    fun theMenuHasTheTagsRowsOnlyOnATagsPage() {
        val page = TagPage()
        rule.setContent { EnsydoTheme { Column {
            TagMenuRows(page) { closed++ }
            TagRemoveRow(page, { closed++ }) { removed += it }
        } } }
        assertEquals(0, count("tag-rename-item") + count("tag-remove-item"))
        page.tag = "work"
        rule.waitForIdle()
        rule.onNodeWithTag("tag-colour").performClick()
        assertEquals(TagAsk.Colour, page.ask)
        rule.onNodeWithTag("tag-rename-item").performClick()
        assertEquals(TagAsk.Rename, page.ask)
        rule.onNodeWithTag("tag-remove-item").performClick()
        assertEquals(listOf("work"), removed)
        assertEquals(3, closed)
    }

    // @feature:tags.view
    @Test
    fun renameStartsFromTheTagAndSavesWhatWasTyped() {
        rule.setContent { EnsydoTheme { Column { TagRenameBody("work", onSave = { renamed += it }) } } }
        rule.onNodeWithTag("tag-rename-input").performTextClearance()
        rule.onNodeWithTag("tag-rename-save").assertIsNotEnabled()
        rule.onNodeWithTag("tag-rename-input").performTextInput("job")
        rule.onNodeWithTag("tag-rename-save").performClick()
        assertEquals(listOf("job"), renamed)
    }

    /** A name another tag has: it says which one is left, and says it no more for a new name. */
    // @feature:tags.view
    @Test
    fun renameSaysWhichTagItMergesWith() {
        rule.setContent { EnsydoTheme { Column { TagRenameBody("work", listOf("Home", "work"), onSave = { renamed += it }) } } }
        rule.onNodeWithTag("tag-rename-note").assertExists()
        rule.onNodeWithTag("tag-rename-input").performTextClearance()
        rule.onNodeWithTag("tag-rename-input").performTextInput("#home")
        await { count("tag-rename-merge") > 0 }
        rule.onNodeWithTag("tag-rename-merge").assertTextEquals("A tag called Home exists: the tasks will have only that one.")
        rule.onNodeWithTag("tag-rename-input").performTextInput("work")
        await { count("tag-rename-merge") == 0 }
        rule.onNodeWithTag("tag-rename-save").performClick()
        assertEquals(listOf("#homework"), renamed)
    }

    /** A pick is saved at once; No colour goes back to the automatic one. */
    // @feature:tags.view
    @Test
    fun aColourPickIsSavedAtOnce() {
        rule.setContent {
            EnsydoTheme { Column { TagColourBody("work", TagColour("red", picked = false), FakeColorPicker, { t, c -> coloured += t to c }) { done++ } } }
        }
        await { count("color-swatches") > 0 }
        rule.onNodeWithTag("color-pink").performClick()
        await { coloured.isNotEmpty() }
        assertEquals(listOf<Pair<String, String?>>("work" to "pink"), coloured)
        // It stays for another look, and Done closes it.
        assertEquals(0, done)
        rule.onNodeWithTag("sheet-done").performClick()
        assertEquals(1, done)
    }

    /** No colour takes the picked one away: the core's automatic colour again (colorTag with none). */
    // @feature:tags.view
    @Test
    fun noColourGoesBackToTheAutomaticOne() {
        rule.setContent {
            EnsydoTheme { Column { TagColourBody("work", TagColour("pink", picked = true), FakeColorPicker, { t, c -> coloured += t to c }) { done++ } } }
        }
        await { count("color-swatches") > 0 }
        rule.onNodeWithTag("color-none").performClick()
        await { coloured.isNotEmpty() }
        assertEquals(listOf<Pair<String, String?>>("work" to null), coloured)
    }

    /** Two pages (the same tag's too): the one that goes clears only what it set itself. */
    // @feature:tags.view
    @Test
    fun aPageGoingClearsOnlyWhatItSet() {
        val page = TagPage()
        val under = Any()
        val over = Any()
        page.shows(under, "work")
        page.shows(over, "work")
        page.coloured(over, TagColour("pink", true))
        page.coloured(under, TagColour("red", false))
        page.ask = TagAsk.Rename
        page.left(under)
        assertEquals("work", page.tag)
        assertEquals(TagColour("pink", true), page.colour)
        assertEquals(TagAsk.Rename, page.ask)
        page.left(over)
        assertNull(page.tag)
        assertNull(page.colour)
        assertNull(page.ask)
    }

    // @feature:tags.view
    @Test
    fun theViewModelCarriesTheTagsColour() {
        val json = JSONObject(
            """{"view":{"kind":"tag","tag":"work"},"options":{"view":{"group":"none","sort":"due","dir":"asc"},"group":"none","sort":"due","dir":"asc","groupings":[],"sortings":[],"doneMode":"off"},"groups":[],"done":[],"offersDone":true,"tagColor":{"color":"pink","picked":true,"auto":"red"}}""",
        )
        val m = ViewPageModel.parse(json)
        assertEquals(TagColour("pink", true, "red"), m.tagColor)
        assertEquals("pink", m.tagColor?.stored)
        assertNull(TagColour("red", false).stored)
        json.remove("tagColor")
        assertNull(ViewPageModel.parse(json).tagColor)
    }
}
