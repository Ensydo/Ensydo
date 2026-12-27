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
 * Settings › Two-factor authentication at the phone's 412 dp: the Account section with its row
 * on (light) and off (dark), setting up (light, dark), the backup codes (light, dark) and "Confirm
 * it's you" (light, dark).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TwoStepScreenshotTest {
    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // The page itself, or a sheet of it.
            if (!sheet) SettingsFrame { Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), content = body) }
            else CompositionLocalProvider(LocalRipples provides true) {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover).padding(vertical = 8.dp), content = body)
            }
        }
    }

    private val setup = TwoStepEnd.Setup("JBSWY3DPEHPK3PXPJBSWY3DP", "JBSW Y3DP EHPK 3PXP JBSW Y3DP", "otpauth://totp/x")
    private val codes = TwoStepEnd.Codes(listOf("4f2k-9q8m", "x7hd-2v3c", "m9pw-6t4z", "c2ne-8r5y", "q3va-7j1k", "h8su-5x2b", "w6ty-3n9d", "z1fb-4m7g"))

    @Composable
    private fun Section(state: TwoStepState) {
        AccountSettingsSection(AccountSettingsState(emailVerified = true), "a@example.com", {}, {}, {}, {}, { _, _ -> }, twoStep = { TwoStepRow(state, TwoStepActions()) })
    }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun onLight() = capture("two-step-on-light", sheet = false) { Section(TwoStepState(info = TwoStepEnd.Info(true, 1_796_292_000_000, 8))) }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun offDark() = capture("two-step-off-dark", sheet = false) { Section(TwoStepState(info = TwoStepEnd.Info(false, null, 0))) }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun setupLight() = capture("two-step-setup-light", sheet = true) { SetupBody(setup, TwoStepState(), TwoStepActions()) }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun setupDark() = capture("two-step-setup-dark", sheet = true) { SetupBody(setup, TwoStepState(error = "wrong_code"), TwoStepActions()) }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun codesLight() = capture("two-step-codes-light", sheet = true) { CodesBody(codes) {} }

    // @feature:account.two-step
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun codesDark() = capture("two-step-codes-dark", sheet = true) { CodesBody(codes) {} }

    // @feature:account.reauth
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun reauthLight() = capture("reauth-light", sheet = true) { ReauthBody(TwoStepState(), TwoStepActions()) }

    // @feature:account.reauth
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun reauthDark() = capture("reauth-dark", sheet = true) { ReauthBody(TwoStepState(error = "invalid_credentials"), TwoStepActions()) }
}
