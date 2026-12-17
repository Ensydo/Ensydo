package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Creating an account at the phone's 412 dp: the form (light), the emailed code (dark), the recovery key (both). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SignUpScreenshotTest {
    private val state = UiState(phase = Phase.SignedOut, signingUp = true)

    private fun capture(name: String, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { body() } }
    }

    // @feature:account.sign-up
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun form() = capture("signup-form-light") { SignInBody(state.copy(signInError = "email_taken")) { _, _, _ -> } }

    // @feature:account.sign-up
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun code() = capture("signup-code-dark") { SignUpCodeBody(state.copy(signUpCodeTo = "a@example.com"), {}, {}, {}) }

    // @feature:account.sign-up
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun recoveryKeyLight() = capture("signup-recovery-key-light") { RecoveryKeyBody(KEY) {} }

    // @feature:account.sign-up
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun recoveryKeyDark() = capture("signup-recovery-key-dark") { RecoveryKeyBody(KEY) {} }

    private companion object {
        val KEY = RecoveryKey("K7QM-2XHD-9TPR-WC4N-B8FJ-3LVZ-6YGS-EA5U")
    }
}
