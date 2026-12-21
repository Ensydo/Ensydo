package com.ensydo.nativeapp.ui

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse's head band: search, Routines, the calendar and the Reminders bell open their places, above the lists. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowseSheetComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()

    private fun app() = rule.setContent {
        EnsydoTheme {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(scope).apply { browseH = 3000f } }
            BrowseCard(
                BrowseSheetScreenshotTest.SAMPLE,
                remember { Chrome() },
                cards,
                Place.Inbox,
                onOpenInbox = { opened += "inbox" },
                onOpenList = { opened += "list:$it" },
                onOpenCalendar = { opened += "calendar" },
                onOpenReminders = { opened += "reminders" },
                onOpenPlace = { opened += "place:$it" },
                onOpenSearch = { opened += "search" },
            )
        }
    }

    // @feature:search.search
    // @feature:habits.page
    // @feature:calendar.views
    // @feature:reminders.page
    @Test
    fun theHeadOpensSearchRoutinesTheCalendarAndReminders() {
        app()
        for ((tag, want) in listOf(
            "browse-search" to "search",
            "browse-routines" to "place:Routines",
            "browse-calendar" to "calendar",
            "browse-reminders" to "reminders",
        )) {
            rule.onNodeWithTag(tag).performClick()
            rule.waitForIdle()
            assertEquals(want, opened.lastOrNull())
        }
    }

    // @feature:views.sidebar
    @Test
    fun theHeadSitsAboveTheListsInTheSidebarsOrder() {
        app()
        val search = rule.onNodeWithTag("browse-search").getBoundsInRoot()
        val routines = rule.onNodeWithTag("browse-routines").getBoundsInRoot()
        val calendar = rule.onNodeWithTag("browse-calendar").getBoundsInRoot()
        val head = rule.onNodeWithTag("browse-head").getBoundsInRoot()
        val inbox = rule.onNodeWithText("Inbox").getBoundsInRoot()
        val today = rule.onNodeWithText("Today").getBoundsInRoot()
        val list = rule.onNodeWithText("Groceries").getBoundsInRoot()
        assertTrue(search.bottom <= routines.top && routines.bottom <= calendar.top)
        assertTrue(calendar.bottom <= head.bottom && head.bottom <= inbox.top)
        assertTrue(inbox.bottom <= today.top && today.bottom <= list.top)
        // The Reminders tool is the head's bell, no longer a row among the lists.
        assertEquals(0, rule.onAllNodesWithText("Reminders").fetchSemanticsNodes().size)
    }
}
