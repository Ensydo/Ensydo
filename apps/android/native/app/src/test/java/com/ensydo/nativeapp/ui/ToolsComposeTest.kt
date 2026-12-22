package com.ensydo.nativeapp.ui

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The web's tool switcher on a phone is Browse (MobileNavMenu, BrowseRow): the lists in its
 * column, Routines and the Calendar in its row, Updates (the bell) and Archive in its head. Each
 * tool the native app has is one tap from Browse the same way, the open one marked. (Updates'
 * other tabs and the Archive's Completed and Won't do: updates.for-you, history.*.)
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ToolsComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()

    private fun app(calendar: Boolean = false, reminders: Boolean = false, bin: Route.Bin? = null) = rule.setContent {
        EnsydoTheme {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(scope).apply { browseH = 3000f } }
            BrowseCard(
                BrowseSheetScreenshotTest.SAMPLE,
                remember { Chrome() },
                cards,
                Place.Inbox,
                onOpenInbox = { opened += "lists:inbox" },
                onOpenList = { opened += "lists:$it" },
                calendar = calendar,
                onOpenCalendar = { opened += "calendar" },
                reminders = reminders,
                onOpenReminders = { opened += "updates" },
                bin = bin,
                onOpenBin = { opened += if (it == Route.Archive) "archive" else "trash" },
                onOpenPlace = { opened += if (it == Place.Routines) "routines" else "place:$it" },
            )
        }
    }

    // @feature:views.tools
    @Test
    fun everyToolIsOneTapFromBrowse() {
        app()
        // (The head's by their tags; the rows in Browse's scroller by their names)
        val tools = listOf(
            "Groceries" to "lists:groceries",
            "#browse-routines" to "routines",
            "#browse-calendar" to "calendar",
            "#browse-reminders" to "updates",
            "Archived lists" to "archive",
        )
        for ((at, want) in tools) {
            if (at.startsWith("#")) rule.onNodeWithTag(at.drop(1)).performClick()
            else rule.onNodeWithText(at).performScrollTo().performClick()
            rule.waitForIdle()
            assertEquals(want, opened.lastOrNull())
        }
    }

    // @feature:views.tools
    @Test
    fun theOpenToolIsMarked() {
        app(calendar = true)
        rule.onNodeWithTag("browse-calendar").assertIsSelected()
    }

    // @feature:views.tools
    @Test
    fun theArchiveIsMarkedWhileItShows() {
        app(bin = Route.Archive)
        rule.onNodeWithText("Archived lists").performScrollTo().assertIsSelected()
    }
}
