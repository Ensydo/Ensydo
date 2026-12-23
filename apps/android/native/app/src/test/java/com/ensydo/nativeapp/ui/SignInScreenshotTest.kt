package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Signing in at the phone's 412 dp: the form, a wrong password in German in the dark, and the two-step code. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SignInScreenshotTest {
    private val state = UiState(phase = Phase.SignedOut)

    private fun capture(name: String, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { body() } }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun form() = capture("signin-form-light") { SignInBody(state) { _, _, _ -> } }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun wrongPasswordInGerman() = capture("signin-error-de-dark") { SignInBody(state.copy(signInError = "invalid_credentials")) { _, _, _ -> } }

    /** "Create account" on a server that takes none without an invitation. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun inviteOnly() = capture("signin-invite-only-light") { SignInBody(state.copy(signInError = "invite_only"), onPasskey = {}) { _, _, _ -> } }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun twoStep() = capture("signin-two-step-light") { TwoStepBody(state, {}, {}) }
}
