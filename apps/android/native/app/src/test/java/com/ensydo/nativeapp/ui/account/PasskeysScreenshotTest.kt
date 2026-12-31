package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalRipples
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.SheetSurface
import com.ensydo.nativeapp.ui.SignInBody
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Passkeys at the phone's 412 dp: the log-in after one that can't unlock (light, dark)
 * and Settings › Account with its Passkeys group (light, dark).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PasskeysScreenshotTest {
    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // The page itself, or a sheet of it.
            if (!sheet) SettingsFrame { Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), content = body) }
            else CompositionLocalProvider(LocalRipples provides !name.startsWith("passkey-signin")) {
                SheetSurface(body)
            }
        }
    }

    private val rows = listOf(
        PasskeyRow("cred-1", "Google Password Manager", true, Ago(40, Ago.Unit.Day), true, Ago(3, Ago.Unit.Hour)),
        PasskeyRow("cred-2", "1Password", false, Ago(2, Ago.Unit.Day), false, null),
    )

    @Composable
    private fun Section(state: PasskeysState) {
        AccountSettingsSection(
            AccountSettingsState(emailVerified = true),
            "a@example.com",
            {}, {}, {}, {}, { _, _ -> },
            passkeys = { PasskeysGroup(state, PasskeysActions(), it) },
        )
    }

    /** A passkey that can't unlock: the log-in says to use the password. */
    @Composable
    private fun Failing() = EnsydoTheme { SignInBody(UiState(signInError = "passkey_cant_unlock"), onPasskey = {}) { _, _, _ -> } }

    // @feature:account.login-passkey
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun signInLight() = captureRoboImage("screenshots/passkey-signin-light.png") { Failing() }

    // @feature:account.login-passkey
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun signInDark() = captureRoboImage("screenshots/passkey-signin-dark.png") { Failing() }

    // @feature:account.passkeys
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun settingsLight() = capture("passkeys-light", sheet = false) { Section(PasskeysState(rows = rows, notice = PasskeyNotice.Added)) }

    // @feature:account.passkeys
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun settingsDark() = capture("passkeys-dark", sheet = false) { Section(PasskeysState(rows = rows)) }
}
