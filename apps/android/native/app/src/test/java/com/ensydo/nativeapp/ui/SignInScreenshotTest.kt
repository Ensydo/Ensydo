package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.ServerFound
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

    private fun capture(name: String, body: @Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { body() }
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

    // @feature:account.login-two-step
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun backupCode() = capture("signin-backup-code-de-dark") { TwoStepBody(state.copy(signInError = "wrong_code"), {}, {}, backup = true) }

    /** The other ways in, on their sheet. */
    // @feature:account.app-handoff
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun moreWays() = captureRoboImage("screenshots/signin-more-light.png") { EnsydoTheme { SheetSurface { MoreWays(true, {}, {}, {}, {}) } } }

    // @feature:account.app-handoff
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun moreWaysInGerman() = captureRoboImage("screenshots/signin-more-de-dark.png") { EnsydoTheme { SheetSurface { MoreWays(true, {}, {}, {}, {}) } } }

    // @feature:account.app-handoff
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun browser() = capture("signin-browser-light") { BrowserBody(state, {}, {}) }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun server() = capture("signin-server-light") { ServerBody(DEFAULT_SERVER, { ServerFound.None }, {}, {}) }

    /** Another server is used: the log-in names it, and its page leads back to Ensydo's. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun ownServer() = capture("signin-own-server-dark") {
        val at = remember { mutableStateOf("https://tasks.example.org") }
        SignInBody(state, fields = SignInFields(at, remember { mutableStateOf("ada@example.com") }, remember { mutableStateOf("") })) { _, _, _ -> }
    }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun ownServersPage() = capture("signin-server-de-dark") { ServerBody("https://tasks.example.org", { ServerFound.None }, {}, {}) }

    /** German at the largest letters on a small phone: it scrolls, nothing is cut. */
    @Test
    @Config(qualifiers = "de-w360dp-h640dp-xhdpi", fontScale = 2f)
    fun largest() = capture("signin-form-de-largest") { SignInBody(state) { _, _, _ -> } }
}
