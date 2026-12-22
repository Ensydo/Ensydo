package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Empty Inbox, lists and Today: what they say and offer to start with. */
class EmptyTest : NotesComposeTest() {
    // @feature:onboarding.empty-states
    @Test
    fun theWebsSplitMakesTheFirstSentenceTheHeading() {
        assertEquals("Nothing planned for today" to "", emptySplit("Nothing planned for today."))
        assertEquals("What's up next?" to "", emptySplit("What's up next?"))
        assertEquals("No archived lists" to "Archive a list from its menu.", emptySplit("No archived lists. Archive a list from its menu."))
    }

    // @feature:onboarding.empty-states
    @Test
    fun theInboxAsksWhatsUpNextAndSaysWhereThePlusIs() {
        rule.setContent { EnsydoTheme { ListEmpty(inbox = true) } }
        rule.onNodeWithText("What's up next?").assertExists()
        rule.onNodeWithTag("empty-plus").assertTextEquals("Tap + to add a task or note.")
    }

    // @feature:onboarding.empty-states
    @Test
    fun anotherListHasNothingYet() {
        rule.setContent { EnsydoTheme { ListEmpty(inbox = false) } }
        rule.onNodeWithText("No tasks or notes yet").assertExists()
    }

    // @feature:onboarding.empty-states
    @Test
    fun anEmptyTodayOffersANewTaskAndAllDoneSaysSo() {
        var taps = 0
        rule.setContent { EnsydoTheme { TodayEmpty(allDone = false) { taps++ } } }
        rule.onNodeWithText("Nothing planned for today").assertExists()
        rule.onNodeWithTag("empty-new-task").performClick()
        assertEquals(1, taps)
    }

    // @feature:onboarding.empty-states
    @Test
    fun allDoneForToday() {
        rule.setContent { EnsydoTheme { TodayEmpty(allDone = true) {} } }
        rule.onNodeWithTag("empty-today-done").assertExists()
        rule.onNodeWithText("All done for today").assertExists()
        rule.onNodeWithTag("empty-new-task").assertDoesNotExist()
    }
}
