package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Account at the phone's 412 dp: the section (light), the password change's sheet
 * (dark), the signed-in devices (dark) and the privacy note's sheet (light).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountSettingsScreenshotTest {
    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Column(Modifier.fillMaxWidth().background(if (sheet) c.popover else c.background).padding(vertical = 8.dp)) { body() }
        }
    }

    // @feature:account.email-confirm
    // @feature:account.change-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun section() = capture("account-settings-light", sheet = false) {
        AccountSettingsSection(AccountSettingsState(emailVerified = false), "a@example.com", {}, {}, {}, {}, { _, _ -> })
    }

    // @feature:account.change-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun changePassword() = capture("account-change-password-dark", sheet = true) {
        ChangePasswordBody(AccountSettingsState(passwordError = "invalid_credentials"), { _, _ -> }, {})
    }

    // @feature:account.logout-others
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun devices() = capture("account-devices-dark", sheet = false) {
        DevicesGroup(AccountSettingsState(devices = sampleDevices), {}, {})
    }

    // @feature:account.privacy-note
    @Test
    @Config(qualifiers = "w412dp-h2600dp-xxhdpi")
    fun privacyNote() = capture("account-privacy-note-light", sheet = true) {
        PrivacyNote(sampleInstance, Modifier.padding(horizontal = 16.dp))
    }
}
