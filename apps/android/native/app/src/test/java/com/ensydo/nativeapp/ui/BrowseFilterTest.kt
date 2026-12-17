package com.ensydo.nativeapp.ui

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseFilter
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse lists the saved filters; one opens its page, and while it shows it's the current row, not the open list. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowseFilterTest : NotesComposeTest() {
    private val browse = BrowseModel(
        inbox = BrowsePlace("inbox", "Inbox", 0, 0),
        areas = listOf(BrowseArea(null, null, false, listOf(BrowsePlace("work", "Work", 0, 0)))),
        headings = false,
        filters = listOf(BrowseFilter("f1", "Focus")),
    )

    private fun show(openFilter: String?, opened: MutableList<String> = mutableListOf()) = rule.setContent {
        EnsydoTheme {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(scope).apply { browseH = 3000f } }
            BrowseCard(
                UiState(browse = browse, spaceId = "work"),
                remember { Chrome() },
                cards,
                Place.Inbox,
                onOpenInbox = {},
                onOpenList = {},
                openFilter = openFilter,
                onOpenFilter = { opened += it },
            )
        }
    }

    // @feature:notes.list-description
    @Test
    fun aSavedFiltersRowOpensItsPage() {
        val opened = mutableListOf<String>()
        show(null, opened)
        rule.onNodeWithTag("list:work").assertIsSelected()
        rule.onNodeWithTag("filter:f1").assertIsNotSelected().performClick()
        rule.waitForIdle()
        assertEquals(listOf("f1"), opened)
    }

    // @feature:notes.list-description
    @Test
    fun whileAFiltersPageShowsItsRowIsCurrentAndTheOpenListsIsNot() {
        show("f1")
        rule.onNodeWithTag("filter:f1").assertIsSelected()
        rule.onNodeWithTag("list:work").assertIsNotSelected()
    }
}
