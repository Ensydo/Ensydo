package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.feedback.FeedbackThread
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Feedback's card, and Send feedback's sheet as it opens, at the phone's 412 dp, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackScreenshotTest {
    private fun page(name: String, threads: List<FeedbackThread> = emptyList()) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                SettingsContent(
                    Appearance(),
                    SettingsModel(),
                    remember { Chrome() },
                    {},
                    page = "yourfeedback",
                    version = "1.42.0",
                    feedback = {
                        FeedbackSection(FeedbackSend.Idle, null, local = true, home = "", onSend = {}, onReset = {})
                        YourFeedback(threads, FeedbackThreadActions())
                    },
                )
            }
        }
    }

    /** The sheet's form on the sheet's colour, without the platform's window (a local profile: the address field). */
    private fun form(name: String, accountEmail: String?) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background)) {
                Column(Modifier.fillMaxWidth().padding(top = 80.dp).background(c.popover, RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).padding(top = 16.dp)) {
                    FeedbackForm(FeedbackSend.Idle, accountEmail, accountEmail == null, "https://app.ensydo.com", {}, {})
                }
            }
        }
    }

    // @feature:feedback.send
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun card() = page("settings-feedback")

    // @feature:feedback.thread
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun threads() = page("settings-feedback-threads", feedbackSample)

    // @feature:feedback.thread
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun threadsDark() = page("settings-feedback-threads-dark", feedbackSample)

    private fun thread(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background)) {
                Column(Modifier.fillMaxWidth().padding(top = 80.dp).background(c.popover, RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).padding(top = 16.dp)) {
                    FeedbackThreadSheet(feedbackSample[0], FeedbackThreadActions())
                }
            }
        }
    }

    // @feature:feedback.thread
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun openThread() = thread("feedback-thread")

    // @feature:feedback.thread
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun openThreadDark() = thread("feedback-thread-dark")

    // @feature:feedback.send
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheetLocal() = form("feedback-sheet", null)

    // @feature:feedback.send
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun sheetSignedInDark() = form("feedback-sheet-dark", "anna@example.com")
}
