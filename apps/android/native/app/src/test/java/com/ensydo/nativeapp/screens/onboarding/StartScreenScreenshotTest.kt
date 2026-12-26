package com.ensydo.nativeapp.screens.onboarding

import com.ensydo.nativeapp.LeftAccount
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The start screen at the phone's 412 dp, as the web's (apps/web e2e-screenshots: account/start):
 * what everyone signed out sees (Sync my devices, Log in) light, dark and with a large font; and
 * Get started behind its developer switch (VGdZPQAR), light and dark; the ways with an account
 * as the server decides them (V2tb0rPV): no new accounts (Log in) light and dark, and new accounts
 * with nothing for sale (Log in or sign up); a kept local profile's Continue, light and dark.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartScreenScreenshotTest {
    private fun capture(name: String, local: Boolean = false, ways: StartWays? = StartWays.SyncAndLogIn) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), local = local, ways = ways) }
    }

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("start-screen-light")

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("start-screen-dark")

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeFont() = capture("start-screen-large")

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun getStartedLight() = capture("start-screen-local-light", local = true)

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun getStartedDark() = capture("start-screen-local-dark", local = true)

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logInLight() = capture("start-screen-login-light", ways = StartWays.LogIn)

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun logInDark() = capture("start-screen-login-dark", ways = StartWays.LogIn)

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logInOrSignUpLight() = capture("start-screen-signup-light", ways = StartWays.LogInOrSignUp)

    // @feature:account.logout
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun loggedOutLight() = captureRoboImage("screenshots/start-screen-logged-out-light.png") {
        EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), left = LeftAccount.LoggedOut) }
    }

    // A local profile kept here: Continue (riEC3FLV).
    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun continueLight() = captureRoboImage("screenshots/start-screen-continue-light.png") {
        EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), local = true, accounts = false, kept = true) }
    }

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun continueDark() = captureRoboImage("screenshots/start-screen-continue-dark.png") {
        EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), local = true, accounts = false, kept = true) }
    }
}
