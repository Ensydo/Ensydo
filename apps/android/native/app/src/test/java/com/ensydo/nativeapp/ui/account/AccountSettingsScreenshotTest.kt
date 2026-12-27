package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRipples
import com.ensydo.nativeapp.ui.SettingsFrame
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Account at the phone's 412 dp: the section (light), the address's change (light, and its
 * code dark), the password change's sheet (dark), the signed-in devices (dark), the privacy note's sheet (light), Delete account's sheet
 * (light) and the safety code with Delete account's row (dark).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountSettingsScreenshotTest {
    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // The page itself, or a sheet of it.
            if (!sheet) SettingsFrame { Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), content = body) }
            else CompositionLocalProvider(LocalRipples provides true) {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover).padding(vertical = 8.dp), content = body)
            }
        }
    }

    // @feature:account.email-confirm
    // @feature:account.change-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun section() = capture("account-settings-light", sheet = false) {
        AccountSettingsSection(AccountSettingsState(emailVerified = false), "a@example.com", {}, {}, {}, {}, { _, _ -> })
    }

    // @feature:account.change-email
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun changeEmail() = capture("account-change-email-light", sheet = true) {
        ChangeEmailBody(EmailChange(error = "email_taken"), { _, _, _ -> }, {}, {})
    }

    // @feature:account.change-email
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun changeEmailCode() = capture("account-change-email-code-dark", sheet = true) {
        ChangeEmailBody(EmailChange(sentTo = "b@example.com"), { _, _, _ -> }, {}, {})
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
    // (All of it, tall: at this density its difference still fits in a test's memory.)
    @Config(qualifiers = "w412dp-h2900dp-xhdpi")
    fun privacyNote() = capture("account-privacy-note-light", sheet = true) {
        PrivacyNote(sampleInstance, Modifier.padding(horizontal = 16.dp))
    }

    // @feature:account.delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun deleteAccount() = capture("account-delete-light", sheet = true) {
        DeleteAccountBody(sampleDelete, AccountSettingsState(deleteError = "shared_lists"), true, { _, _ -> }, { _, _ -> }, {})
    }

    // @feature:account.safety-code
    // @feature:account.delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun safetyCodeAndDelete() = capture("account-safety-code-dark", sheet = false) {
        SafetyCodeGroup("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8")
        DeleteAccountGroup({}, Modifier.padding(top = 24.dp))
    }

    /** The code is there to be compared, so all of it shows at a large text size too. */
    // @feature:account.safety-code
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun safetyCodeLarge() = capture("account-safety-code-large", sheet = false) {
        SafetyCodeGroup("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8")
    }
}
