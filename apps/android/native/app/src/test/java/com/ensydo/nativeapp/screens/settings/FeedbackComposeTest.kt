package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.feedback.FeedbackDraft
import com.ensydo.nativeapp.feedback.FeedbackMessage
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.feedback.FeedbackThread
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/** Send feedback's sheet (FeedbackForm): what goes, where replies go, and how a send ends. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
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
        rule.onNodeWithTag("feedback-reply-line").assertTextContains("We reply here in the app.")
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
        rule.onNodeWithTag("feedback-reply-line").assertTextContains("We reply here, and by email to a•••@example.com.")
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
        rule.onNodeWithText("Thanks! We’ll reply here.").assertExists()
        assertEquals(0, closed)
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals(1, closed)
    }

    // @feature:feedback.offline-queue
    @Test
    fun writtenOfflineItSaysItSendsLater() {
        state = FeedbackSend.Kept
        rule.mainClock.autoAdvance = false
        show()
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithText("Saved. It sends when you’re online.").assertExists()
    }

    // @feature:feedback.thread
    @Test
    fun aThreadOpensWithTheTeamsReplyIsSeenAndAnswered() {
        val looked = mutableListOf<String?>()
        val seen = mutableListOf<String>()
        val answers = mutableListOf<Pair<String, String>>()
        var threads by mutableStateOf(feedbackSample)
        rule.setContent {
            EnsydoTheme {
                Column { YourFeedback(threads, FeedbackThreadActions(looked::add, { t, a -> answers += t to a }, seen::add)) }
            }
        }
        rule.waitForIdle()
        assertEquals(listOf<String?>(null), looked)
        assertEquals(3, count("feedback-thread-row"))
        rule.onAllNodesWithContentDescription("New reply").assertCountEquals(1)
        rule.onNodeWithText("Replied").assertExists()
        rule.onNodeWithText("Waiting to send").assertExists()
        rule.onNodeWithText("Fixed in 2026.12.4").assertExists()
        rule.onNodeWithText("The list jumps when I swipe.").performClick()
        rule.waitForIdle()
        assertEquals(listOf(null, "a"), looked)
        assertEquals(listOf("a"), seen)
        rule.onNodeWithText("Thanks, we’re looking into it.").assertExists()
        rule.onNode(hasTestTag("feedback-answer-send") and inSight).assertIsNotEnabled()
        rule.onNodeWithTag("feedback-answer").performTextInput(" On the web too. ")
        tap("feedback-answer-send")
        rule.waitForIdle()
        assertEquals(listOf("a" to "On the web too."), answers)
        // The text stays until the answer shows in the thread: one that couldn't be kept isn't lost.
        rule.onNodeWithTag("feedback-answer").assertTextContains("On the web too.", substring = true)
        rule.onNode(hasTestTag("feedback-answer-send") and inSight).assertIsNotEnabled()
        val mine = FeedbackMessage("e", false, "On the web too.", "2026-12-22T09:00:00.000Z", waiting = true)
        threads = listOf(feedbackSample[0].let { it.copy(messages = it.messages + mine) }) + feedbackSample.drop(1)
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodes(hasTestTag("feedback-answer") and hasText("On the web too.", substring = true)).fetchSemanticsNodes().size)
        // However long the next one is, Send stays in sight.
        rule.onNodeWithTag("feedback-answer").performTextInput("line\n".repeat(80))
        rule.onNode(hasTestTag("feedback-answer-send") and inSight).assertIsEnabled()
    }

    // @feature:feedback.send
    @Test
    fun aFormClosedWhileItsMessageGoesIsTheSameOneAgainAndAFreshOneOnceItWent() {
        rule.setContent {
            EnsydoTheme { Column { FeedbackSection(state, null, true, "", { sent += it; state = FeedbackSend.Sending }, { state = FeedbackSend.Idle }) } }
        }
        rule.onNodeWithTag("help-feedback-write").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("feedback-text").performTextInput("Hi there")
        tap("feedback-send")
        rule.waitForIdle()
        androidx.test.espresso.Espresso.pressBack()
        rule.waitForIdle()
        state = FeedbackSend.Refused
        rule.onNodeWithTag("help-feedback-write").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("feedback-text").assertTextContains("Hi there")
        rule.onNodeWithTag("feedback-problem").assertExists()
        androidx.test.espresso.Espresso.pressBack()
        rule.waitForIdle()
        state = FeedbackSend.Kept
        rule.onNodeWithTag("help-feedback-write").performClick()
        rule.waitForIdle()
        assertEquals(FeedbackSend.Idle, state)
        assertEquals(0, rule.onAllNodes(hasText("Hi there")).fetchSemanticsNodes().size)
    }

    // @feature:feedback.thread
    @Test
    fun nothingSentShowsNoThreads() {
        rule.setContent { EnsydoTheme { Column { YourFeedback(emptyList(), FeedbackThreadActions()) } } }
        assertEquals(0, count("your-feedback"))
    }
}

/** Three threads: one replied and not seen, one waiting to go, one fixed. */
internal val feedbackSample = listOf(
    FeedbackThread(
        "a", "replied", null, "2026-12-20T09:12:00.000Z",
        listOf(
            FeedbackMessage("a", false, "The list jumps when I swipe.", "2026-12-20T09:12:00.000Z", screenshot = true),
            FeedbackMessage("b", true, "Thanks, we’re looking into it.", "2026-12-21T14:30:00.000Z"),
        ),
        unread = true,
    ),
    FeedbackThread("c", "waiting", null, "2026-12-19T08:00:00.000Z", listOf(FeedbackMessage("c", false, "Could tags have icons?", "2026-12-19T08:00:00.000Z", waiting = true))),
    FeedbackThread("d", "fixed", "2026.12.4", "2026-12-02T08:00:00.000Z", listOf(FeedbackMessage("d", false, "The widget stays empty after a restart, until I open the app once.", "2026-12-02T08:00:00.000Z"))),
)
