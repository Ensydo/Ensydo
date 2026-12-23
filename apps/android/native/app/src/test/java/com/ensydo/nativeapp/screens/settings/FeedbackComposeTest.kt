package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.feedback.FeedbackDraft
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Send feedback's sheet (FeedbackForm): what goes, where replies go, and how a send ends. */
class FeedbackComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<FeedbackDraft>()
    private var closed = 0
    private var state by mutableStateOf(FeedbackSend.Idle)

    private fun show(accountEmail: String? = null, local: Boolean = true) {
        rule.setContent {
            EnsydoTheme {
                Column { FeedbackForm(state, accountEmail, local, "https://app.ensydo.com", { sent += it }, { closed++ }) }
            }
        }
    }

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    // @feature:feedback.send
    @Test
    fun aLocalProfileSendsTheTextDeviceInfoAndAnAddress() {
        show()
        rule.onNode(hasTestTag("feedback-send") and inSight).assertIsNotEnabled()
        rule.onNodeWithTag("feedback-text").performTextInput("  The list jumps.  ")
        rule.onNodeWithTag("feedback-email").performTextInput("me@example")
        // An address the server wouldn't take holds Send back.
        rule.onNode(hasTestTag("feedback-send") and inSight).assertIsNotEnabled()
        rule.onNodeWithTag("feedback-email").performTextInput(".com")
        tap("feedback-send")
        rule.waitForIdle()
        val draft = sent.single()
        assertEquals("The list jumps.", draft.text)
        assertEquals("me@example.com", draft.email)
        val device = draft.device!!
        assertEquals(true, device.platform.endsWith("(Android app)"))
        assertEquals(true, device.language.startsWith("${draft.locale} ("))
        // No reply line without an account there: the address is how we reply.
        assertEquals(0, count("feedback-reply-line"))
    }

    // @feature:feedback.send
    @Test
    fun deviceInfoOffSendsOnlyTheMessageAndSaysSo() {
        show()
        rule.onNodeWithTag("feedback-text").performTextInput("Hi")
        tap("feedback-device")
        tap("feedback-see-sent")
        rule.onNodeWithText("Only your message. No device info.").assertExists()
        tap("feedback-send")
        rule.waitForIdle()
        assertNull(sent.single().device)
        assertNull(sent.single().email)
    }

    // @feature:feedback.send
    @Test
    fun seeWhatsSentShowsTheDeviceInfo() {
        show(local = false)
        tap("feedback-see-sent")
        rule.onNodeWithText("(Android app)", substring = true).assertExists()
        rule.onNodeWithText("Synced (app.ensydo.com)").assertExists()
    }

    // @feature:feedback.send
    @Test
    fun signedInThereRepliesGoToTheAccountsAddress() {
        show(accountEmail = "anna@example.com", local = false)
        rule.onNodeWithTag("feedback-reply-line").assertTextContains("We reply by email to a•••@example.com.")
        assertEquals(0, count("feedback-email"))
        rule.onNodeWithTag("feedback-text").performTextInput("Hi")
        tap("feedback-send")
        rule.waitForIdle()
        assertNull(sent.single().email)
    }

    // @feature:feedback.send
    @Test
    fun whileSendingSendWaitsAndARefusalKeepsTheText() {
        show()
        rule.onNodeWithTag("feedback-text").performTextInput("Hi")
        state = FeedbackSend.Sending
        rule.onNode(hasTestTag("feedback-send") and inSight).assertIsNotEnabled()
        state = FeedbackSend.Refused
        rule.onNodeWithTag("feedback-problem").assertTextContains("Check the email address", substring = true)
        rule.onNodeWithTag("feedback-text").assertTextContains("Hi")
        rule.onNode(hasTestTag("feedback-send") and inSight).assertIsEnabled()
        state = FeedbackSend.Later
        rule.onNodeWithTag("feedback-problem").assertTextContains("Are you offline?", substring = true)
    }

    // @feature:feedback.send
    @Test
    fun sentThanksAndClosesByItself() {
        // The test clock runs only when told: the thank-you shows, then the sheet closes at its time.
        state = FeedbackSend.Sent
        rule.mainClock.autoAdvance = false
        show()
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithTag("feedback-sent").assertExists()
        rule.onNodeWithText("Thanks!").assertExists()
        assertEquals(0, closed)
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals(1, closed)
    }
}
