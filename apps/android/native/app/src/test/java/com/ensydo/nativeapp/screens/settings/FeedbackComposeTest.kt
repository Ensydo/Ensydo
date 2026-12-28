package com.ensydo.nativeapp.screens.settings

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.feedback.FeedbackDraft
import com.ensydo.nativeapp.feedback.FeedbackMessage
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.feedback.FeedbackThread
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SheetSurface
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/** Send feedback's sheet (FeedbackForm): what goes, where replies go, and how a send ends. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class FeedbackComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<FeedbackDraft>()
    private var closed = 0
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private var state by mutableStateOf(FeedbackSend.Idle)

    private fun show(accountEmail: String? = null, local: Boolean = true) {
        rule.setContent {
            EnsydoTheme {
                SheetSurface { FeedbackForm(state, accountEmail, local, "https://app.ensydo.com", { emptySet() }, { sent += it }, { closed++ }) }
            }
        }
    }

    /** Settings' card with the sheet it opens, as the app has them. */
    @Composable
    private fun Card(onSend: (FeedbackDraft) -> Unit, onReset: () -> Unit) {
        val door = rememberFeedbackDoor()
        FeedbackSection { door.open(state, onReset) }
        FeedbackSheet(door, state, null, true, "", { emptySet() }, onSend, onReset)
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
            EnsydoTheme { Column { Card({ sent += it; state = FeedbackSend.Sending }) { state = FeedbackSend.Idle } } }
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

    @Test
    fun signingOutClosesTheSheetAndLetsItsTextGo() {
        val door = FeedbackDoor()
        var resets = 0
        door.signedOut { resets++ }
        assertEquals(0, resets)
        door.open(FeedbackSend.Refused) { resets++ }
        val round = door.round
        door.signedOut { resets++ }
        assertEquals(listOf(false, true, 1), listOf(door.open, door.round > round, resets))
    }

    // @feature:feedback.screenshot-redact
    @Test
    fun aScreenshotIsAddedBlackedOutSentAndRemoved() {
        val file = File(app.filesDir, "picked.png")
        val phone = Bitmap.createBitmap(412, 915, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF7FB8E6.toInt()) }
        file.outputStream().use { phone.compress(Bitmap.CompressFormat.PNG, 100, it) }
        var picked: Uri? = Uri.fromFile(File(app.filesDir, "nothing"))
        val picker = object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                    dispatchResult(requestCode, picked)
                }
            }
        }
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker) {
                    SheetSurface { FeedbackForm(state, null, true, "", { emptySet() }, { sent += it }, { closed++ }) }
                }
            }
        }
        // Not a picture: it says so, and there's none.
        tap("feedback-add-screenshot")
        await { count("feedback-screenshot-failed") == 1 }
        // Changed their mind: nothing happens.
        picked = null
        tap("feedback-add-screenshot")
        rule.waitForIdle()
        assertEquals(0, count("feedback-screenshot"))
        picked = Uri.fromFile(file)
        tap("feedback-add-screenshot")
        await { count("feedback-screenshot") == 1 }
        assertEquals(0, count("feedback-screenshot-failed"))
        tap("feedback-redact")
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("picture-hint").assertTextContains("Only this copy is sent.", substring = true)
        rule.onNodeWithTag("picture-canvas").performTouchInput {
            down(center)
            for (i in 1..8) moveTo(center + Offset(20f * i, 20f * i))
            up()
        }
        // It can't be made: the editor stays with the part, and says so.
        val source = File(app.cacheDir, "feedback").listFiles { f -> f.extension == "png" }!!.single()
        val away = File(app.filesDir, "away")
        source.renameTo(away)
        rule.onNodeWithTag("picture-save").performClick()
        await { rule.onAllNodes(hasText("Couldn’t black it out.", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(1, count("picture-canvas"))
        away.renameTo(source)
        rule.onNodeWithTag("picture-save").performClick()
        await { count("picture-canvas") == 0 }
        // Its small picture is read beside the main thread.
        await { rule.onAllNodes(hasTestTag("feedback-screenshot-picture"), useUnmergedTree = true).fetchSemanticsNodes().size == 1 }
        tap("feedback-device")
        tap("feedback-see-sent")
        rule.onNodeWithText("Only your message and the screenshot. No device info.").assertExists()
        rule.onNodeWithText("The screenshot goes as you see it", substring = true).assertExists()
        assertEquals(0, rule.onAllNodes(hasText("Never sent", substring = true)).fetchSemanticsNodes().size)
        rule.onRoot().captureRoboImage("screenshots/feedback-sheet-screenshot.png")
        rule.onNodeWithTag("feedback-text").performTextInput("Hi")
        tap("feedback-send")
        rule.waitForIdle()
        val shot = sent.single().shot!!
        assertEquals(1, shot.boxes.size)
        val goes = BitmapFactory.decodeFile(shot.sent)
        assertEquals(0xFF000000.toInt(), goes.getPixel(shot.boxes[0].x.toInt() + 2, shot.boxes[0].y.toInt() + 2))
        assertEquals(0xFF7FB8E6.toInt(), goes.getPixel(5, 5))
        tap("feedback-screenshot-remove")
        await { !File(shot.sent).exists() }
        assertEquals(1, count("feedback-add-screenshot"))
        tap("feedback-send")
        rule.waitForIdle()
        assertNull(sent.last().shot)
    }

    // @feature:feedback.screenshot-take
    @Test
    fun aScreenshotIsTakenGreyedOutAndIsOnlyThereAfterDone() {
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    Txt("Call the clinic", Type.row, LocalColors.current.foreground, Modifier.padding(24.dp))
                    Card({ sent += it }) { }
                }
            }
        }
        rule.onNodeWithTag("help-feedback-write").performClick()
        rule.waitForIdle()
        fun files() = File(app.cacheDir, "feedback").list().orEmpty().size
        /** The view behind's title, in what's kept at [path]: whether it can be read. */
        fun read(path: String): Boolean {
            val b = BitmapFactory.decodeFile(path)
            val px = rule.density.density
            for (y in 0 until (70 * px).toInt()) for (x in 0 until (200 * px).toInt()) if (Color.red(b.getPixel(x, y)) < 90) return true
            return false
        }
        tap("feedback-take-screenshot")
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("picture-hint").assertTextContains("Your own text is greyed out.", substring = true)
        rule.onNodeWithTag("feedback-show-text").assertIsOff()
        rule.onNodeWithTag("picture-editor").captureRoboImage("screenshots/feedback-take-greyed.png")
        // Left: nothing is added, and nothing stays.
        rule.onNodeWithTag("picture-close").performClick()
        await { count("picture-canvas") == 0 && files() == 0 }
        assertEquals(0, count("feedback-screenshot"))
        // Done, as it is: greyed out.
        tap("feedback-take-screenshot")
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("picture-save").performClick()
        await { count("feedback-screenshot") == 1 && count("picture-canvas") == 0 }
        rule.onNodeWithTag("feedback-text").performTextInput("Hi")
        tap("feedback-send")
        rule.waitForIdle()
        val grey = sent.last().shot!!
        assertEquals(false, read(grey.sent))
        // With its text, on purpose: remembered when it's opened again, and off again.
        tap("feedback-redact")
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("feedback-show-text").performClick()
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("picture-hint").assertTextContains("Drag over anything private", substring = true)
        rule.onNodeWithTag("picture-save").performClick()
        await { count("picture-canvas") == 0 }
        tap("feedback-send")
        rule.waitForIdle()
        assertEquals(true, read(sent.last().shot!!.sent))
        assertEquals(false, read(sent.last().shot!!.source))
        await { files() == 2 }
        tap("feedback-redact")
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("feedback-show-text").assertIsOn()
        rule.onNodeWithTag("feedback-show-text").performClick()
        await { count("picture-canvas") == 1 }
        rule.onNodeWithTag("picture-save").performClick()
        await { count("picture-canvas") == 0 }
        tap("feedback-send")
        rule.waitForIdle()
        assertEquals(false, read(sent.last().shot!!.sent))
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
