package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.Forgot
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.Reset
import com.ensydo.nativeapp.ResetStep
import com.ensydo.nativeapp.UiState
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A forgotten password at the phone's 412 dp: the forgot form (light), "Check your email" (dark),
 * and the reset link's steps: the recovery key (light), starting over (dark), the new password
 * with the authenticator's code (light).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ResetScreenshotTest {
    private val state = UiState(phase = Phase.SignedOut)
    private val reset = Reset("https://app.ensydo.com", "tok", "ada@example.com")

    private fun capture(name: String, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { body() } }
    }

    // @feature:account.forgot-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun forgot() = capture("forgot-form-light") {
        ForgotBody(state.copy(forgot = Forgot("https://app.ensydo.com", "ada@example.com")), {}, {})
    }

    // @feature:account.forgot-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun sent() = capture("forgot-sent-dark") {
        ForgotSentBody(state.copy(forgot = Forgot("https://app.ensydo.com", "ada@example.com", sentTo = "ada@example.com", resendIn = 42)), {}, {})
    }

    // @feature:account.reset-recovery-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun key() = capture("reset-key-light") {
        ResetBody(state.copy(reset = reset.copy(step = ResetStep.Key), signInError = "wrong_recovery_key"), ResetActions())
    }

    // @feature:account.forgot-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun startOver() = capture("reset-start-over-dark") { ResetBody(state.copy(reset = reset.copy(step = ResetStep.StartOver)), ResetActions()) }

    // @feature:account.forgot-password
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun password() = capture("reset-password-light") {
        ResetBody(state.copy(reset = reset.copy(step = ResetStep.Password, twoStep = true, keyKept = true)), ResetActions())
    }
}
