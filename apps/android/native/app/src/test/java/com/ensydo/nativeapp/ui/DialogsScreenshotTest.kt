package com.ensydo.nativeapp.ui

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.isDialog
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.reminders.NotifyExplainDialog
import com.ensydo.nativeapp.screens.share.InviteAsk
import com.ensydo.nativeapp.screens.share.InviteAskDialog
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.account.LogOutOthersSheet
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The small dialogs that ask before something happens: the invite's two, log out elsewhere, reminders. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DialogsScreenshotTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<Application>()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private fun dialog(name: String, content: @Composable () -> Unit) {
        compose.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() } }
        }
        compose.onNode(isDialog()).captureRoboImage("screenshots/dialog-$name.png")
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
    fun logOutOthers() {
        compose.setContent { EnsydoTheme { SettingsFrame { LogOutOthersSheet(3, {}, {}) } } }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/dialog-log-out-others-dark.png")
    }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun reminders() = dialog("reminders-de-light") { NotifyExplainDialog({}, {}) }
}
