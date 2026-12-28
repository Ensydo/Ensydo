package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.isDialog
import com.ensydo.nativeapp.reminders.NotifyExplainDialog
import com.ensydo.nativeapp.screens.share.InviteAsk
import com.ensydo.nativeapp.screens.share.InviteAskDialog
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.withActivity
import com.ensydo.nativeapp.ui.account.LogOutOthersSheet
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The small dialogs that ask before something happens: the invite's two, log out elsewhere, reminders. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DialogsScreenshotTest {
    private val compose = composeRule()

    @get:Rule
    val chain = withActivity(compose)

    private fun dialog(name: String, content: @Composable () -> Unit) {
        compose.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() } }
        }
        compose.onNode(isDialog()).captureRoboImage("screenshots/dialog-$name.png")
    }

    /** The questions that are sheets: the whole screen, once they're up. */
    private fun sheet(name: String, content: @Composable () -> Unit) {
        compose.setContent { EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() } } }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/dialog-$name.png")
    }

    private val changed = InviteAsk.KeyChanged("mara@example.com", "1f3a 90bc 77de 4c21 08aa 5be9 d1f0 6c34")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun keyChanged() = dialog("key-changed-light") { InviteAskDialog(changed, {}, {}, "x") }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun keyChangedLargeGerman() = dialog("key-changed-de-large-dark") { InviteAskDialog(changed, {}, {}, "x") }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun noAccount() = dialog("no-account-light") { InviteAskDialog(InviteAsk.NoAccount("mara@example.com"), {}, {}, "x") }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun logOutOthers() = sheet("log-out-others-dark") { SettingsFrame { LogOutOthersSheet(3, {}, {}) } }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun reminders() = sheet("reminders-de-light") { NotifyExplainDialog({}, {}) }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun localTasksDelete() = sheet("local-tasks-delete-light") { LocalTasksDeleteDialog({}, {}) }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun unsentCommentsLargeGerman() = sheet("unsent-comments-de-large-dark") { UnsentCommentsDialog(2, {}, {}) }
}
